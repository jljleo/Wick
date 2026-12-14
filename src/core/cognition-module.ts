import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../storage/store.ts';
import type { CognitionMessageDelta, MemoryItem, MemoryScope, RetractionTombstone } from '../storage/cognition-store.ts';
import { cognitionSettingsSchema, type CognitionSettings } from './cognition-settings.ts';
import {
  cognitionActionSchema, dreamerOutputSchema, dreamRunReportSchema, normalizeTopicText, topicFingerprint,
  type ClockPort, type CognitionActionResult, type CognitionModule, type DreamerProactiveCandidate,
  type DreamRunReport, type DreamRunResult, type DreamRunReportStatus, type ModelInferencePort, type SystemPowerPort,
} from './cognition-contract.ts';

const DEFAULT_MAX_CODE_POINTS = 700;
const RETRACTION_GUARD_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DREAM_MESSAGES = 80;
const MAX_TRANSCRIPT_CHARS = 16000;
const MAX_INFERRED_CHARS = 8000;
const MAX_TOMBSTONE_CHARS = 4000;
const MAX_USER_PROMPT_CHARS = 30000;

const dreamerMetaSchema = z.object({
  watermarkRowId: z.number().int().nonnegative(),
  watermarkMessageId: z.string().min(1).max(100).nullable().default(null),
  day: z.string().max(10),
  dreamsToday: z.number().int().nonnegative(),
  failedAttemptsToday: z.number().int().nonnegative().default(0),
  lastReport: dreamRunReportSchema.nullable(),
}).strict();
type DreamerMeta = z.infer<typeof dreamerMetaSchema>;

const EMPTY_META: DreamerMeta = {
  watermarkRowId: 0, watermarkMessageId: null, day: '', dreamsToday: 0,
  failedAttemptsToday: 0, lastReport: null,
};

export type CognitionModuleDeps = {
  store: Store;
  clock: ClockPort;
  power: SystemPowerPort;
  model: ModelInferencePort;
  settings: () => CognitionSettings;
};

const codePoints = (text: string) => [...text].length;

function truncateCodePoints(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}

function memoryTier(item: MemoryItem): number {
  return item.scope === 'temporary' ? 0 : item.origin === 'explicit' ? 1 : 2;
}

function memoryConcreteness(item: MemoryItem): number {
  return item.scope === 'project' || item.scope === 'scene' ? 0 : 1;
}

function compareMemories(a: MemoryItem, b: MemoryItem): number {
  return memoryTier(a) - memoryTier(b)
    || memoryConcreteness(a) - memoryConcreteness(b)
    || b.updatedAt.localeCompare(a.updatedAt);
}

function scopeLabel(scope: MemoryScope): string {
  return scope === 'global' ? '全局' : scope === 'temporary' ? '临时'
    : scope === 'project' ? '项目' : '场景';
}

function memoryLabel(item: MemoryItem): string {
  if (item.condition) return item.origin === 'inferred' ? `${item.condition}·推测` : item.condition;
  const label = scopeLabel(item.scope);
  return item.origin === 'inferred' ? `${label}·推测` : label;
}

function mergeRefs(...groups: Array<string | null | undefined | string[]>): string[] {
  const refs: string[] = [];
  for (const group of groups) {
    for (const ref of Array.isArray(group) ? group : [group]) {
      if (typeof ref !== 'string' || !ref.trim() || refs.includes(ref)) continue;
      refs.push(ref.trim().slice(0, 200));
      if (refs.length === 20) return refs;
    }
  }
  return refs;
}

function extractJson(rawText: string): unknown {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/u, '');
  return JSON.parse(trimmed);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class CognitionModuleCore implements CognitionModule {
  readonly #store: Store;
  readonly #clock: ClockPort;
  readonly #power: SystemPowerPort;
  readonly #model: ModelInferencePort;
  readonly #settingsSource: () => CognitionSettings;

  constructor(deps: CognitionModuleDeps) {
    this.#store = deps.store;
    this.#clock = deps.clock;
    this.#power = deps.power;
    this.#model = deps.model;
    this.#settingsSource = deps.settings;
  }

  #settings(): CognitionSettings {
    return cognitionSettingsSchema.parse(this.#settingsSource());
  }

  #nowIso(): string {
    return this.#clock.now().toISOString();
  }

  #day(now = this.#clock.now()): string {
    return now.toISOString().slice(0, 10);
  }

  #meta(): DreamerMeta {
    return this.#store.cognition.getMeta('dreamer', dreamerMetaSchema) ?? { ...EMPTY_META };
  }

  #report(status: DreamRunReportStatus, overrides: Partial<DreamRunReport> = {}): DreamRunReport {
    return dreamRunReportSchema.parse({
      status, ranAt: this.#nowIso(), processedTurns: 0, addedInferred: 0,
      narrowedCount: 0, expiredCount: 0, discardedByTombstone: 0, ...overrides,
    });
  }

  /** Persists the latest report without moving the watermark (aborts stay retryable). */
  #persist(report: DreamRunReport): DreamRunReport {
    this.#store.cognition.setMeta('dreamer', { ...this.#meta(), lastReport: report }, this.#nowIso());
    return report;
  }

  /** A failed model call counts toward the day's attempt budget so the 60s poll cannot hammer it. */
  #recordFailure(report: DreamRunReport): DreamRunReport {
    const meta = this.#meta();
    const now = this.#clock.now();
    const today = this.#day(now);
    const sameDay = meta.day === today;
    this.#store.cognition.setMeta('dreamer', {
      ...meta,
      day: today,
      // A failure after midnight starts a fresh day: yesterday's success count must not leak in.
      dreamsToday: sameDay ? meta.dreamsToday : 0,
      failedAttemptsToday: sameDay ? meta.failedAttemptsToday + 1 : 1,
      lastReport: report,
    }, now.toISOString());
    return report;
  }

  #fail(code: Extract<CognitionActionResult, { ok: false }>['code'], message: string): CognitionActionResult {
    return { ok: false, code, message, snapshot: this.inspect() };
  }

  #inScope(item: MemoryItem, projectKey: string): boolean {
    if (item.scope === 'global' || item.scope === 'temporary') return true;
    // Stage A has no project domain yet: without a hint, project/scene items still apply.
    // A supplied project key narrows them to that project.
    return projectKey === '' || item.scopeKey === projectKey;
  }

  #revocationGuard(sessionId: string, now: Date): string | null {
    const cutoff = new Date(now.getTime() - RETRACTION_GUARD_MS).toISOString();
    const recent = this.#store.cognition.listTombstones(sessionId)
      .filter(tombstone => tombstone.retractedAt >= cutoff)
      .slice(0, 3);
    if (recent.length === 0) return null;
    return `[已撤销偏好，勿沿用历史对话中的旧习惯] ${truncateCodePoints(recent.map(t => t.summary).join('；'), 120)}`;
  }

  buildTurnContext(input: {
    sessionId: string;
    scopeHint?: { projectKey?: string };
    maxCodePoints?: number;
  }): { runtimeContextText: string | null; appliedItemIds: string[] } {
    const sessionId = z.string().min(1).max(80).parse(input.sessionId);
    const max = z.number().int().min(1).max(4000).parse(input.maxCodePoints ?? DEFAULT_MAX_CODE_POINTS);
    if (!this.#settings().enabled) return { runtimeContextText: null, appliedItemIds: [] };
    const now = this.#clock.now();
    const nowIso = now.toISOString();
    const projectKey = z.string().max(120).parse(input.scopeHint?.projectKey ?? '').trim();
    const memories = this.#store.cognition.listActiveMemories(nowIso)
      .filter(item => this.#inScope(item, projectKey))
      .sort(compareMemories);
    const attentions = this.#store.cognition.listActiveAttentions(nowIso).slice(0, 6);

    const lines: Array<{ id: string | null; text: string }> = [];
    const guard = this.#revocationGuard(sessionId, now);
    if (guard) lines.push({ id: null, text: guard });
    for (const item of memories) lines.push({ id: item.id, text: `- [${memoryLabel(item)}] ${item.content}` });
    for (const item of attentions) {
      const due = item.dueAt ? `（截止 ${item.dueAt.slice(0, 10)}）` : '';
      lines.push({ id: item.id, text: `- [关注] ${item.summary}${due}` });
    }

    let text = '[长期认知]';
    const appliedItemIds: string[] = [];
    let included = false;
    for (const line of lines) {
      const candidate = `${text}\n${line.text}`;
      if (codePoints(candidate) > max) continue;
      text = candidate;
      included = true;
      if (line.id) appliedItemIds.push(line.id);
    }
    if (!included) return { runtimeContextText: null, appliedItemIds: [] };
    return { runtimeContextText: text, appliedItemIds };
  }

  inspect() {
    const nowIso = this.#nowIso();
    return {
      preferences: this.#store.cognition.listActiveMemories(nowIso),
      attentions: this.#store.cognition.listActiveAttentions(nowIso),
      lastDreamReport: this.#meta().lastReport,
    };
  }

  applyUserAction(cmd: unknown): CognitionActionResult {
    const command = cognitionActionSchema.parse(cmd);
    if (!this.#settings().enabled) {
      return this.#fail('disabled', '个人认知已关闭，请先在「WALLA 眼中的我」中开启。');
    }
    const nowIso = this.#nowIso();
    switch (command.action) {
      case 'remember': {
        const scopeKey = command.scopeKey ?? '';
        const condition = command.condition ?? '';
        const duplicate = this.#store.cognition.listActiveMemories(nowIso).find(item =>
          item.origin === 'explicit' && item.scope === command.scope && item.scopeKey === scopeKey
          && item.condition === condition && item.content === command.content);
        if (duplicate) {
          return { ok: true, itemId: duplicate.id, version: duplicate.version, snapshot: this.inspect() };
        }
        const fingerprint = topicFingerprint(command.content);
        const tombstone = this.#store.cognition.findTombstone(fingerprint);
        const insert = () => this.#store.cognition.upsertMemory({
          id: randomUUID(), scope: command.scope, scopeKey, condition, content: command.content,
          origin: 'explicit', evidenceRefs: mergeRefs(command.evidenceRef),
          expiresAt: command.expiresAt ?? null, nowIso,
        });
        // An explicit user re-add overrides their own L1 retraction; tombstones only block Dreamer.
        const result = tombstone
          ? this.#store.cognition.transaction(() => {
            this.#store.cognition.deleteTombstones(fingerprint);
            return insert();
          })
          : insert();
        if (!result.ok) return this.#fail(result.code, '记忆写入冲突，请刷新后重试。');
        return { ok: true, itemId: result.item.id, version: result.item.version, snapshot: this.inspect() };
      }
      case 'correct': {
        const current = this.#store.cognition.listActiveMemories(nowIso).find(item => item.id === command.id);
        if (!current) return this.#fail('not_found', '找不到这条偏好，可能已被撤回。');
        const result = this.#store.cognition.upsertMemory({
          id: current.id,
          scope: command.scope ?? current.scope,
          scopeKey: command.scopeKey ?? current.scopeKey,
          condition: command.condition ?? current.condition,
          content: command.content,
          origin: 'explicit',
          evidenceRefs: mergeRefs(current.evidenceRefs, command.evidenceRef),
          expiresAt: command.expiresAt !== undefined ? command.expiresAt : current.expiresAt,
          expectedVersion: command.expectedVersion,
          nowIso,
        });
        if (!result.ok) return this.#fail(result.code, '偏好已在别处更新，请刷新最新内容后重试。');
        return { ok: true, itemId: result.item.id, version: result.item.version, snapshot: this.inspect() };
      }
      case 'retract': {
        const active = this.#store.cognition.listActiveMemories(nowIso);
        const targets = command.id
          ? active.filter(item => item.id === command.id)
          : active.filter(item => {
            const topic = normalizeTopicText(command.topicSummary);
            const content = normalizeTopicText(item.content);
            return topic !== '' && (content.includes(topic) || topic.includes(content));
          }).slice(0, 5);
        if (command.id && targets.length === 0) return this.#fail('not_found', '找不到这条偏好，可能已被撤回。');
        try {
          this.#store.cognition.transaction(() => {
            if (targets.length === 0) {
              this.#store.cognition.addTombstone({
                id: randomUUID(), topicFingerprint: topicFingerprint(command.topicSummary),
                summary: command.topicSummary,
                evidenceCutoffId: command.evidenceCutoffId ?? `topic:${command.topicSummary}`,
                sessionId: command.sessionId ?? null, retractedAt: nowIso,
              });
              return;
            }
            for (const target of targets) {
              const retracted = this.#store.cognition.markMemoryRetractedWithTombstone({
                id: target.id,
                expectedVersion: command.id ? command.expectedVersion ?? target.version : target.version,
                tombstone: {
                  id: randomUUID(),
                  topicFingerprint: topicFingerprint(target.content),
                  summary: command.topicSummary,
                  evidenceCutoffId: command.evidenceCutoffId
                    ?? target.evidenceRefs[target.evidenceRefs.length - 1] ?? `memory:${target.id}`,
                  sessionId: command.sessionId ?? null,
                  retractedAt: nowIso,
                },
                nowIso,
              });
              if (!retracted.ok) throw new RetractConflict(retracted.code);
            }
          });
        } catch (error) {
          if (error instanceof RetractConflict) {
            return this.#fail(error.code, '偏好已在别处更新，请刷新最新内容后重试。');
          }
          throw error;
        }
        return {
          ok: true,
          itemId: targets.length === 1 ? targets[0]?.id : undefined,
          snapshot: this.inspect(),
        };
      }
      case 'track_attention': {
        const duplicate = this.#store.cognition.listActiveAttentions(nowIso)
          .find(item => item.summary === command.summary);
        if (duplicate) {
          return { ok: true, itemId: duplicate.id, version: duplicate.version, snapshot: this.inspect() };
        }
        const result = this.#store.cognition.upsertAttention({
          id: randomUUID(), summary: command.summary, dueAt: command.dueAt ?? null,
          linkedTaskIds: command.linkedTaskIds ?? [], evidenceRef: command.evidenceRef ?? null, nowIso,
        });
        if (!result.ok) return this.#fail(result.code, '关注写入冲突，请刷新后重试。');
        return { ok: true, itemId: result.item.id, version: result.item.version, snapshot: this.inspect() };
      }
      case 'resolve_attention': {
        const result = this.#store.cognition.resolveAttention({
          id: command.id, expectedVersion: command.expectedVersion, status: command.status, nowIso,
        });
        if (!result.ok) return this.#fail(result.code, '关注已在别处更新，请刷新最新内容后重试。');
        return { ok: true, itemId: result.item.id, version: result.item.version, snapshot: this.inspect() };
      }
    }
  }

  async consolidate(signal: AbortSignal, options: { manual?: boolean } = {}): Promise<DreamRunResult> {
    const manual = options.manual === true;
    const settings = this.#settings();
    // Skipped states are telemetry, not history: never overwrite the last effective report.
    if (!settings.enabled || !settings.dreamerEnabled) return this.#report('skipped_disabled');
    if (signal.aborted) return this.#persist(this.#report('aborted'));
    const meta = this.#meta();
    if (!manual) {
      const power = this.#power.snapshot();
      if (power.suspended || (power.onBattery && !settings.allowOnBattery)) {
        return this.#report('skipped_power');
      }
      if (meta.day === this.#day()
        && meta.dreamsToday + meta.failedAttemptsToday >= settings.maxDreamsPerDay) {
        return this.#report('skipped_daily_cap');
      }
    }
    // A deleted task/session removes the last processed message; rowids may then be reused, so
    // reset the cursor instead of letting a stale watermark swallow the new rows.
    const tailGone = meta.watermarkMessageId !== null
      && !this.#store.cognition.hasMessage(meta.watermarkMessageId);
    const maxRowId = this.#store.cognition.maxMessageRowId();
    const cursor = tailGone || meta.watermarkRowId > maxRowId ? 0 : meta.watermarkRowId;
    const delta = this.#store.cognition.listMessageDelta(cursor, MAX_DREAM_MESSAGES);
    if (delta.length === 0) return this.#report('skipped_no_delta');

    const inferred = this.#store.cognition.listActiveMemories(this.#nowIso())
      .filter(item => item.origin === 'inferred');
    const tombstones = this.#store.cognition.listTombstones();
    const prompt = this.#buildPrompt(delta, inferred, tombstones);
    let rawText: string;
    try {
      const response = await this.#model.completeJson({
        systemPrompt: prompt.systemPrompt, userPrompt: prompt.userPrompt,
        modelOverride: settings.dreamerModel ?? null, signal, usageTag: 'cognition:dreamer',
      });
      rawText = response.rawText;
    } catch (error) {
      if (signal.aborted) {
        return this.#persist(this.#report('aborted', { processedTurns: prompt.processedTurns }));
      }
      return this.#recordFailure(this.#report('failed', {
        processedTurns: prompt.processedTurns,
        error: `Dreamer 推理失败：${errorMessage(error)}`.slice(0, 1000),
      }));
    }
    if (signal.aborted) {
      return this.#persist(this.#report('aborted', { processedTurns: prompt.processedTurns }));
    }
    let output;
    try {
      output = dreamerOutputSchema.parse(extractJson(rawText));
    } catch (error) {
      return this.#recordFailure(this.#report('failed', {
        processedTurns: prompt.processedTurns,
        error: `Dreamer 输出无法解析：${errorMessage(error)}`.slice(0, 1000),
      }));
    }
    // Re-read settings after the await: disabling cognition/Dreamer must stop an in-flight commit.
    const latest = this.#settings();
    if (!latest.enabled || !latest.dreamerEnabled) {
      return this.#report('skipped_disabled', { processedTurns: prompt.processedTurns });
    }
    const report = this.#commit(output, prompt.processedTurns, prompt.lastRowId, prompt.lastMessageId, meta, manual);
    if (report.status !== 'committed' || !output.proactiveCandidates?.length) return report;
    // The fingerprint is host-derived so a drifting model cannot re-open a dismissed topic by editing it.
    const proactiveCandidates: DreamerProactiveCandidate[] = output.proactiveCandidates.map(candidate => ({
      ...candidate,
      fingerprint: topicFingerprint(`${candidate.category}:${candidate.title}`),
    }));
    return { ...report, proactiveCandidates };
  }

  #commit(
    output: ReturnType<typeof dreamerOutputSchema.parse>,
    processedTurns: number,
    watermarkRowId: number,
    watermarkMessageId: string,
    meta: DreamerMeta,
    manual: boolean,
  ): DreamRunReport {
    const now = this.#clock.now();
    const nowIso = now.toISOString();
    const today = this.#day(now);
    const batchRef = `message:${watermarkRowId}`;
    const tombstoneCache = new Map<string, boolean>();
    const isRetracted = (fingerprint: string) => {
      let cached = tombstoneCache.get(fingerprint);
      if (cached === undefined) {
        cached = this.#store.cognition.findTombstone(fingerprint) !== null;
        tombstoneCache.set(fingerprint, cached);
      }
      return cached;
    };
    return this.#store.cognition.transaction(() => {
      const active = new Map(this.#store.cognition.listActiveMemories(nowIso)
        .map(item => [item.id, item] as const));
      let added = 0;
      let narrowed = 0;
      let conflicts = 0;
      let discarded = 0;
      for (const candidate of output.memories) {
        const fingerprints = [candidate.topicFingerprint ?? topicFingerprint(candidate.content),
          topicFingerprint(candidate.content)];
        if (fingerprints.some(isRetracted)) {
          discarded += 1;
          continue;
        }
        if (candidate.action === 'add') {
          const duplicate = [...active.values()].some(item =>
            item.scope === candidate.scope && item.scopeKey === (candidate.scopeKey ?? '')
            && item.condition === (candidate.condition ?? '') && item.content === candidate.content);
          if (duplicate) continue;
          const result = this.#store.cognition.upsertMemory({
            id: randomUUID(), scope: candidate.scope, scopeKey: candidate.scopeKey ?? '',
            condition: candidate.condition ?? '', content: candidate.content, origin: 'inferred',
            evidenceRefs: mergeRefs(candidate.evidenceRefs, batchRef), expiresAt: null, nowIso,
          });
          if (result.ok) {
            added += 1;
            active.set(result.item.id, result.item);
          } else {
            conflicts += 1;
          }
          continue;
        }
        const target = active.get(candidate.id);
        if (!target || target.origin !== 'inferred' || target.version !== candidate.expectedVersion) {
          // Explicit memories are never overwritten, and stale drafts lose the CAS race.
          conflicts += 1;
          continue;
        }
        const result = this.#store.cognition.upsertMemory({
          id: target.id,
          scope: candidate.scope ?? target.scope,
          scopeKey: candidate.scopeKey ?? target.scopeKey,
          condition: candidate.condition ?? target.condition,
          content: candidate.content,
          origin: 'inferred',
          evidenceRefs: mergeRefs(target.evidenceRefs, candidate.evidenceRefs, batchRef),
          expiresAt: target.expiresAt,
          expectedVersion: candidate.expectedVersion,
          nowIso,
        });
        if (result.ok) {
          narrowed += 1;
          active.set(result.item.id, result.item);
        } else {
          conflicts += 1;
        }
      }
      const expired = this.#store.cognition.expireStaleItems(nowIso);
      const status: DreamRunReportStatus = conflicts > 0 && added === 0 && narrowed === 0
        ? 'discarded_conflict' : 'committed';
      const report = this.#report(status, {
        processedTurns,
        addedInferred: added,
        narrowedCount: narrowed,
        expiredCount: expired.memories + expired.attentions,
        discardedByTombstone: discarded,
      });
      const committed = status === 'committed';
      const countsAutomatic = committed && !manual;
      const sameDay = meta.day === today;
      this.#store.cognition.setMeta('dreamer', {
        watermarkRowId,
        watermarkMessageId,
        day: countsAutomatic || !sameDay ? today : meta.day,
        dreamsToday: countsAutomatic
          ? (sameDay ? meta.dreamsToday + 1 : 1)
          : (sameDay ? meta.dreamsToday : 0),
        // A commit that started before midnight must not carry yesterday's failure budget in.
        failedAttemptsToday: sameDay ? meta.failedAttemptsToday : 0,
        lastReport: report,
      }, nowIso);
      return report;
    });
  }

  #buildPrompt(
    delta: CognitionMessageDelta[],
    inferred: MemoryItem[],
    tombstones: RetractionTombstone[],
  ) {
    const systemPrompt = [
      '你是 WALLA 的空闲整理器（Dreamer）。你只能从【新增对话】中用户明确表达的内容提炼稳定的个人偏好，并输出严格 JSON。',
      '规则：',
      '1. 只提炼会跨轮次复用的偏好、纠正或工作方式；一次性要求、临时措辞、单次任务细节不得记为偏好。',
      '2. 绝不把助手自己的建议、网页摘录、翻译原文或选中文本当作事实或偏好。',
      '3. 若【已有推测偏好】中的条目不准确或过度泛化，用 action="narrow" 并携带其 id、expectedVersion 与收窄后的 condition/content。',
      '4. 若候选主题出现在【已撤回主题】，禁止输出；不得以任何措辞复活。',
      '5. condition 描述适用场景（如「汇报进展」「讲技术原理」），content ≤ 300 字符，scope 取 global/project/scene/temporary。',
      '6. 只输出形如 {"memories":[{"action":"add","scope":"global","condition":"汇报进展","content":"先给结论再给细节","evidenceRefs":["message:12"]}],"summary":"一句话"} 的 JSON；没有可学内容时 memories 为空数组。',
      '7. 可选：若发现值得用户主动关注、且能从对话中得到依据的事项，最多在 proactiveCandidates 中放 3 条 {"category","title","reason","evidenceRef?"}；没有就省略该字段，绝不编造。',
    ].join('\n');

    const sections: string[] = [];
    if (inferred.length > 0) {
      const lines: string[] = [];
      let chars = 0;
      for (const item of inferred.slice(0, 60)) {
        const line = `- id=${item.id} v=${item.version} [${item.condition || scopeLabel(item.scope)}] ${item.content}`;
        if (chars + line.length > MAX_INFERRED_CHARS) break;
        lines.push(line);
        chars += line.length + 1;
      }
      if (lines.length > 0) sections.push(`【已有推测偏好】\n${lines.join('\n')}`);
    }
    if (tombstones.length > 0) {
      const lines: string[] = [];
      let chars = 0;
      for (const item of tombstones.slice(0, 60)) {
        const line = `- ${item.summary}`;
        if (chars + line.length > MAX_TOMBSTONE_CHARS) break;
        lines.push(line);
        chars += line.length + 1;
      }
      if (lines.length > 0) sections.push(`【已撤回主题（禁止复活）】\n${lines.join('\n')}`);
    }
    const transcript: string[] = [];
    let transcriptChars = 0;
    let processedTurns = 0;
    let lastRowId = 0;
    let lastMessageId = '';
    for (const message of delta) {
      const line = `${message.role === 'user' ? '用户' : '助手'}: ${message.text.slice(0, 2000)}`;
      // Always include the first message so a batch can never stall the watermark.
      if (transcript.length > 0 && transcriptChars + line.length > MAX_TRANSCRIPT_CHARS) break;
      transcript.push(line);
      transcriptChars += line.length + 1;
      processedTurns += 1;
      lastRowId = message.rowId;
      lastMessageId = message.messageId;
    }
    sections.push(`【新增对话】\n${transcript.join('\n')}`);
    const userPrompt = sections.join('\n\n').slice(0, MAX_USER_PROMPT_CHARS);
    return { systemPrompt, userPrompt, processedTurns, lastRowId, lastMessageId };
  }
}

class RetractConflict extends Error {
  readonly code: Extract<CognitionActionResult, { ok: false }>['code'];
  constructor(code: Extract<CognitionActionResult, { ok: false }>['code']) {
    super(code);
    this.code = code;
  }
}

export function createCognitionModule(deps: CognitionModuleDeps): CognitionModule {
  return new CognitionModuleCore(deps);
}
