import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../storage/store.ts';
import { UserError } from '../storage/domain.ts';
import type { ClockPort, ModelInferencePort, SystemPowerPort } from './cognition-contract.ts';
import {
  commitmentVerdictSchema, hasRecurringField, offerResponseActionSchema, proactivityTriggerSchema,
  registerCommitmentInputSchema,
  type CommitmentDueTrigger, type CommitmentRecord, type DreamerCandidatesTrigger,
  type EvaluateTriggerResult, type ExternalFactsTrigger, type OfferAction, type OfferDispatchIntent,
  type OfferInvalidation, type OfferRecord, type OfferResponseAction, type ProactivityActiveState,
  type ProactivityModule, type ProactivityOutcome, type ProactivityTrigger, type RegisterCommitmentInput,
  type RespondToOfferResult, type TaskSettledTrigger,
} from './proactivity-contract.ts';
import {
  effectiveSourceToggles, proactivitySettingsSchema, type ProactivitySettings,
} from './proactivity-settings.ts';

const OFFER_TTL_MS = 24 * 60 * 60 * 1000;
/** Per-source/per-task cooldown after a non-dismissal answer; dismissals never arm it. */
const COOLDOWN_MS = 30 * 60 * 1000;
/**
 * `cognition_meta` is the existing JSON watermark store; gate attempts live there because a failed
 * call leaves no `usage_records` row and v10 must stay additive (three new tables only).
 */
const GATE_BUDGET_KEY = 'proactivity:gate-budget';
const MAX_PROMPT_CHARS = 6000;

const gateBudgetSchema = z.object({
  day: z.string().max(10),
  attemptsToday: z.number().int().nonnegative(),
  lastAttemptAt: z.iso.datetime().nullable(),
}).strict();
type GateBudget = z.infer<typeof gateBudgetSchema>;

const EMPTY_BUDGET: GateBudget = { day: '', attemptsToday: 0, lastAttemptAt: null };

export type ProactivityModuleDeps = {
  store: Store;
  clock: ClockPort;
  power: SystemPowerPort;
  model: ModelInferencePort;
  settings: () => ProactivitySettings;
};

type NewOffer = {
  sourceKind: OfferRecord['sourceKind'];
  dedupKey: string;
  evidenceFingerprint: string;
  category: string;
  taskId: string | null;
  title: string;
  reason: string;
  actions: OfferAction[];
  preview: string;
  invalidation: OfferInvalidation;
};

type GateDecision =
  | { kind: 'blocked'; outcome: ProactivityOutcome; reason: string }
  | { kind: 'pass'; withdrawnId?: string };

function extractJson(rawText: string): unknown {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/u, '');
  return JSON.parse(trimmed);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function slice(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, Math.max(0, max - 1)) + '…';
}

const defaultCategory = (sourceKind: OfferRecord['sourceKind']) => sourceKind;

class ProactivityModuleCore implements ProactivityModule {
  readonly #store: Store;
  readonly #clock: ClockPort;
  readonly #power: SystemPowerPort;
  readonly #model: ModelInferencePort;
  readonly #settingsSource: () => ProactivitySettings;

  constructor(deps: ProactivityModuleDeps) {
    this.#store = deps.store;
    this.#clock = deps.clock;
    this.#power = deps.power;
    this.#model = deps.model;
    this.#settingsSource = deps.settings;
  }

  #settings(): ProactivitySettings {
    return proactivitySettingsSchema.parse(this.#settingsSource());
  }

  #nowIso(): string {
    return this.#clock.now().toISOString();
  }

  #today(): string {
    return this.#nowIso().slice(0, 10);
  }

  #budget(): GateBudget {
    const stored = this.#store.cognition.getMeta(GATE_BUDGET_KEY, gateBudgetSchema) ?? { ...EMPTY_BUDGET };
    return stored.day === this.#today() ? stored : { ...EMPTY_BUDGET, day: this.#today() };
  }

  #gateCallsToday(): number {
    return this.#budget().attemptsToday;
  }

  /** The attempt is counted before the call so a failure or timeout also burns budget. */
  #recordAttempt(): void {
    const budget = this.#budget();
    this.#store.cognition.setMeta(GATE_BUDGET_KEY, {
      day: budget.day, attemptsToday: budget.attemptsToday + 1, lastAttemptAt: this.#nowIso(),
    }, this.#nowIso());
  }

  #atDailyCap(settings: ProactivitySettings): boolean {
    return this.#gateCallsToday() >= settings.maxGateCallsPerDay;
  }

  #state(): ProactivityActiveState {
    const settings = this.#settings();
    const nowIso = this.#nowIso();
    return {
      generatedAt: nowIso,
      settings: {
        enabled: settings.enabled,
        tier: settings.tier,
        sources: effectiveSourceToggles(settings),
        maxGateCallsPerDay: settings.maxGateCallsPerDay,
        gateCallsToday: this.#gateCallsToday(),
        // Deep-cloned so a renderer-side edit of the snapshot can never reach live settings.
        mcpSources: settings.mcpSources.map(binding => structuredClone(binding)),
      },
      activeOffers: this.#store.proactivity.listActiveOffers(nowIso),
      activeCommitments: this.#store.proactivity.listOpenCommitments(),
      activeMutes: this.#store.proactivity.listActiveMutes(nowIso),
      settledCommitments: this.#store.proactivity.listSettledCommitments(20),
    };
  }

  #result(
    outcome: ProactivityOutcome,
    extra: Partial<Omit<EvaluateTriggerResult, 'outcome' | 'state'>> = {},
  ): EvaluateTriggerResult {
    return {
      outcome, offers: [], commitment: null, withdrawnOfferIds: [], modelCalls: 0, reason: null,
      ...extra, state: this.#state(),
    };
  }

  #respond(
    offer: OfferRecord,
    action: 'accept' | 'refine' | 'ignore' | 'dismissOnce' | 'muteCategory',
    extra: Record<string, unknown> = {},
  ): RespondToOfferResult {
    return { ok: true, action, offer, ...extra, state: this.#state() } as RespondToOfferResult;
  }

  #failure(
    code: Extract<RespondToOfferResult, { ok: false }>['code'],
    message: string,
  ): RespondToOfferResult {
    return { ok: false, code, message, state: this.#state() };
  }

  #muted(category: string, entityKey: string | null): boolean {
    const nowIso = this.#nowIso();
    if (this.#store.proactivity.findActiveMute('category', category, nowIso)) return true;
    return entityKey !== null && this.#store.proactivity.findActiveMute('entity', entityKey, nowIso) !== null;
  }

  #linkedAttentionId(taskId: string): string | null {
    return this.#store.cognition.listActiveAttentions(this.#nowIso())
      .find(item => item.linkedTaskIds.includes(taskId))?.id ?? null;
  }

  /** Baseline run for a task-bound offer: any later run means the evidence is stale. */
  #latestRunId(taskId: string): string | null {
    try {
      const task = this.#store.workspace.task(taskId);
      return this.#store.agents.latestRun(task.primarySessionId)?.id ?? null;
    } catch (error) {
      if (error instanceof UserError && error.status === 404) return null;
      throw error;
    }
  }

  /** Deterministic invalidation + missed-window sweep; never calls the model and never deletes rows. */
  #sweep(): { withdrawn: string[] } {
    const nowIso = this.#nowIso();
    const withdrawn: string[] = [];
    this.#store.proactivity.transaction(() => {
      for (const commitment of this.#store.proactivity.listOpenCommitments()) {
        if (commitment.expiresAt <= nowIso) {
          this.#store.proactivity.updateCommitmentStatus(
            commitment.id, 'expired_missed', '已超过守约有效期，静默失效。', nowIso,
          );
        }
      }
      const activeAttentions = new Set(
        this.#store.cognition.listActiveAttentions(nowIso).map(item => item.id),
      );
      for (const offer of this.#store.proactivity.listLiveOffers()) {
        let next: 'withdrawn' | 'expired' | null = null;
        if (offer.expiresAt <= nowIso) next = 'expired';
        else if (offer.invalidation.boundTaskId) {
          if (this.#taskInvalidated(offer.invalidation.boundTaskId, offer.invalidation.boundRunId ?? null)) {
            next = 'withdrawn';
          }
        }
        if (!next && offer.invalidation.boundAttentionId
          && !activeAttentions.has(offer.invalidation.boundAttentionId)) {
          next = 'withdrawn';
        }
        if (!next && offer.invalidation.boundCommitmentId) {
          const commitment = this.#store.proactivity.commitment(offer.invalidation.boundCommitmentId);
          if (!commitment || (commitment.status !== 'pending' && commitment.status !== 'offered')) {
            next = 'withdrawn';
          }
        }
        if (next) {
          // A system sweep is not a user response: leave responded_at null so cooldown stays clean.
          this.#store.proactivity.updateOfferStatus(offer.id, next, null);
          withdrawn.push(offer.id);
        }
      }
    });
    return { withdrawn };
  }

  #taskInvalidated(taskId: string, boundRunId: string | null): boolean {
    let task;
    try {
      task = this.#store.workspace.task(taskId);
    } catch (error) {
      if (error instanceof UserError && error.status === 404) return true;
      throw error;
    }
    if (task.archivedAt !== null) return true;
    if (boundRunId === null) return false;
    const latest = this.#store.agents.latestRun(task.primarySessionId);
    return latest === null || latest.id !== boundRunId;
  }

  registerCommitment(input: RegisterCommitmentInput): { commitment: CommitmentRecord } {
    if (hasRecurringField(input)) {
      throw new UserError('目前只支持一次性守约，暂不支持周期性或 cron 日程。', 400);
    }
    const parsed = registerCommitmentInputSchema.safeParse(input);
    if (!parsed.success) {
      const detail = parsed.error.issues.map(issue => issue.message).join('；');
      throw new UserError(`守约信息无效：${detail}`, 400);
    }
    const checkAt = new Date(parsed.data.checkAt).toISOString();
    const expiresAt = new Date(parsed.data.expiresAt).toISOString();
    if (expiresAt <= checkAt) throw new UserError('守约有效期必须晚于检查时间。', 400);
    const nowIso = this.#nowIso();
    const commitment = this.#store.proactivity.insertCommitment({
      id: randomUUID(),
      summary: parsed.data.summary,
      condition: parsed.data.condition,
      entityRefs: parsed.data.entityRefs ?? [],
      taskId: parsed.data.taskId ?? null,
      checkAt, expiresAt, status: 'pending', resultSummary: null,
      createdAt: nowIso, updatedAt: nowIso,
    });
    return { commitment };
  }

  async evaluateTrigger(trigger: ProactivityTrigger, signal?: AbortSignal): Promise<EvaluateTriggerResult> {
    const value = proactivityTriggerSchema.parse(trigger);
    const settings = this.#settings();
    if (!settings.enabled) {
      return this.#result('disabled', { reason: '主动提醒已关闭。' });
    }
    if (this.#power.snapshot().suspended) {
      return this.#result('aborted', { reason: '系统已休眠，主动提醒已中止。' });
    }
    const swept = this.#sweep();
    if (signal?.aborted) return this.#result('aborted', { withdrawnOfferIds: swept.withdrawn });
    if (value.kind === 'SystemUnlocked') {
      return this.#result('swept', { withdrawnOfferIds: swept.withdrawn });
    }
    const toggles = effectiveSourceToggles(settings);
    switch (value.kind) {
      case 'TaskSettled': {
        if (!toggles.internalTasks) {
          return this.#result('source_disabled', { withdrawnOfferIds: swept.withdrawn, reason: '内部任务源已关闭。' });
        }
        return this.#taskSettled(value, settings, swept.withdrawn);
      }
      case 'CommitmentDue': {
        if (!toggles.commitments) {
          return this.#result('source_disabled', { withdrawnOfferIds: swept.withdrawn, reason: '守约源已关闭。' });
        }
        return this.#commitmentDue(value, settings, signal, swept.withdrawn);
      }
      case 'DreamerCandidates': {
        if (!toggles.dreamerCandidates) {
          return this.#result('source_disabled', { withdrawnOfferIds: swept.withdrawn, reason: 'Dreamer 候选源未启用。' });
        }
        return this.#dreamerCandidates(value, settings, swept.withdrawn);
      }
      case 'ExternalFacts': {
        if (!toggles.externalMcp) {
          return this.#result('source_disabled', { withdrawnOfferIds: swept.withdrawn, reason: '外部只读信号源未启用。' });
        }
        return this.#externalFacts(value, settings, swept.withdrawn);
      }
    }
    return this.#result('failed', { withdrawnOfferIds: swept.withdrawn, reason: '未知的主动提醒触发。' });
  }

  #taskSettled(
    trigger: TaskSettledTrigger, settings: ProactivitySettings, withdrawnOfferIds: string[],
  ): EvaluateTriggerResult {
    const category = trigger.category?.trim() || defaultCategory('task_settled');
    if (this.#muted(category, trigger.taskId)) {
      return this.#result('muted', { withdrawnOfferIds, reason: `类别「${category}」已被静音。` });
    }
    const now = this.#clock.now();
    const reason = trigger.pendingReason?.trim() || trigger.outcomeSummary.trim()
      || '任务已结束，需要你确认下一步。';
    const actions: OfferAction[] = [
      { id: 'open', label: '查看任务', kind: 'open_workbench', taskId: trigger.taskId },
      {
        id: 'ask', label: trigger.pendingReason ? '让 WALLA 继续处理' : '问问 WALLA', kind: 'dispatch_home',
        prompt: slice(
          trigger.pendingReason
            ? `任务「${trigger.title}」停在：${trigger.pendingReason}。请帮我判断下一步。`
            : `任务「${trigger.title}」的结果：${trigger.outcomeSummary}。请给我下一步建议。`,
          4000,
        ),
      },
    ];
    const offer: NewOffer = {
      sourceKind: 'task_settled',
      dedupKey: `task_settled:${trigger.taskId}`,
      evidenceFingerprint: trigger.evidenceFingerprint,
      category,
      taskId: trigger.taskId,
      title: slice(trigger.title, 160),
      reason: slice(reason, 2000),
      preview: slice(trigger.outcomeSummary, 2000),
      actions,
      invalidation: {
        expiresAt: new Date(now.getTime() + OFFER_TTL_MS).toISOString(),
        boundTaskId: trigger.taskId,
        boundRunId: trigger.runId,
        boundAttentionId: this.#linkedAttentionId(trigger.taskId),
        boundCommitmentId: null,
      },
    };
    return this.#promote(offer, settings, withdrawnOfferIds);
  }

  #dreamerCandidates(
    trigger: DreamerCandidatesTrigger, settings: ProactivitySettings, withdrawnOfferIds: string[],
  ): EvaluateTriggerResult {
    const offers: OfferRecord[] = [];
    let blocked: { outcome: ProactivityOutcome; reason: string } | null = null;
    for (const candidate of trigger.candidates) {
      if (this.#muted(candidate.category, null)) {
        blocked ??= { outcome: 'muted', reason: `类别「${candidate.category}」已被静音。` };
        continue;
      }
      const now = this.#clock.now();
      const offer: NewOffer = {
        sourceKind: 'dreamer_candidates',
        dedupKey: slice(`dreamer:${candidate.fingerprint}`, 200),
        evidenceFingerprint: candidate.fingerprint,
        category: candidate.category,
        taskId: null,
        title: slice(candidate.title, 160),
        reason: slice(candidate.reason, 2000),
        preview: slice(candidate.evidenceRef ?? candidate.reason, 2000),
        actions: [{
          id: 'ask', label: '让 WALLA 看看', kind: 'dispatch_home',
          prompt: slice(`有个可能的关注点：${candidate.title}。原因：${candidate.reason}。请帮我判断是否需要处理。`, 4000),
        }],
        invalidation: { expiresAt: new Date(now.getTime() + OFFER_TTL_MS).toISOString() },
      };
      const result = this.#promote(offer, settings, withdrawnOfferIds);
      if (result.outcome === 'offer_created') offers.push(...result.offers);
      else if (!offers.length) blocked ??= { outcome: result.outcome, reason: result.reason ?? '' };
    }
    if (offers.length) {
      return this.#result('offer_created', {
        offers, withdrawnOfferIds, reason: blocked?.reason ?? null,
      });
    }
    return this.#result(blocked?.outcome ?? 'deduplicated', {
      withdrawnOfferIds, reason: blocked?.reason ?? null,
    });
  }

  #externalFacts(
    trigger: ExternalFactsTrigger, settings: ProactivitySettings, withdrawnOfferIds: string[],
  ): EvaluateTriggerResult {
    if (this.#muted(trigger.category, trigger.sourceId)) {
      return this.#result('muted', {
        withdrawnOfferIds, reason: `类别「${trigger.category}」已被静音。`,
      });
    }
    const now = this.#clock.now();
    const offer: NewOffer = {
      sourceKind: 'external_facts',
      dedupKey: `external:${trigger.sourceId}`,
      evidenceFingerprint: trigger.fingerprint,
      category: trigger.category,
      taskId: null,
      title: slice(trigger.label, 160),
      reason: slice(trigger.summary || trigger.label, 2000),
      preview: slice(trigger.summary, 2000),
      actions: [{
        id: 'ask', label: '让 WALLA 看看', kind: 'dispatch_home',
        prompt: slice(`外部只读信号「${trigger.label}」变化：${trigger.summary}。请帮我判断是否需要处理。`, 4000),
      }],
      invalidation: { expiresAt: new Date(now.getTime() + OFFER_TTL_MS).toISOString() },
    };
    return this.#promote(offer, settings, withdrawnOfferIds);
  }

  /** Gates 2 and 4 (dedup/dismissal/cooldown + daily budget) shared by deterministic sources. */
  #promote(
    offer: NewOffer, settings: ProactivitySettings, withdrawnOfferIds: string[],
  ): EvaluateTriggerResult {
    const nowIso = this.#nowIso();
    const decision = this.#dedupGate(offer.dedupKey, offer.evidenceFingerprint, nowIso);
    if (decision.kind === 'blocked') {
      return this.#result(decision.outcome, { withdrawnOfferIds, reason: decision.reason });
    }
    if (this.#atDailyCap(settings)) {
      return this.#result('daily_cap', {
        withdrawnOfferIds: decision.withdrawnId
          ? [...withdrawnOfferIds, decision.withdrawnId] : withdrawnOfferIds,
        reason: '今日主动提醒预算已用完。',
      });
    }
    const record = this.#store.proactivity.insertOffer({
      id: randomUUID(), ...offer, status: 'active', expiresAt: offer.invalidation.expiresAt,
      surfacedAt: nowIso, respondedAt: null, createdAt: nowIso,
    });
    return this.#result('offer_created', {
      offers: [record],
      withdrawnOfferIds: decision.withdrawnId
        ? [...withdrawnOfferIds, decision.withdrawnId] : withdrawnOfferIds,
    });
  }

  #dedupGate(dedupKey: string, fingerprint: string, nowIso: string): GateDecision {
    const latest = this.#store.proactivity.latestOffer(dedupKey);
    if (!latest) return { kind: 'pass' };
    if (latest.status === 'active') {
      if (latest.evidenceFingerprint === fingerprint) {
        return { kind: 'blocked', outcome: 'deduplicated', reason: '同源证据没有变化，已有待处理提醒。' };
      }
      this.#store.proactivity.updateOfferStatus(latest.id, 'withdrawn', null);
      return { kind: 'pass', withdrawnId: latest.id };
    }
    if (latest.status === 'dismissed' && latest.evidenceFingerprint === fingerprint) {
      return { kind: 'blocked', outcome: 'dismissed_recently', reason: '这次证据已被「先不用」抑制。' };
    }
    const cooldownSince = new Date(new Date(nowIso).getTime() - COOLDOWN_MS).toISOString();
    const recent = this.#store.proactivity.latestRespondedOffer(dedupKey, cooldownSince);
    if (recent) return { kind: 'blocked', outcome: 'cooldown', reason: '同一来源刚处理过，稍后再提醒。' };
    return { kind: 'pass' };
  }

  async #commitmentDue(
    trigger: CommitmentDueTrigger,
    settings: ProactivitySettings,
    signal: AbortSignal | undefined,
    withdrawnOfferIds: string[],
  ): Promise<EvaluateTriggerResult> {
    const commitment = this.#store.proactivity.commitment(trigger.commitmentId);
    if (!commitment) {
      return this.#result('failed', {
        withdrawnOfferIds, reason: '找不到这条守约记录。',
      });
    }
    if (this.#muted(defaultCategory('commitment_due'), commitment.taskId ?? commitment.id)) {
      return this.#result('muted', {
        commitment, withdrawnOfferIds, reason: '守约类别已被静音。',
      });
    }
    const nowIso = this.#nowIso();
    if (commitment.status === 'expired_missed') {
      return this.#result('expired_missed', {
        commitment, withdrawnOfferIds, reason: '已错过守约有效窗口。',
      });
    }
    if (commitment.status !== 'pending') {
      return this.#result('deduplicated', {
        commitment, withdrawnOfferIds, reason: '这条守约已经处理过。',
      });
    }
    if (commitment.checkAt > nowIso) {
      return this.#result('not_due', { commitment, withdrawnOfferIds, reason: '还没到守约检查时间。' });
    }
    if (commitment.expiresAt <= nowIso) {
      const expired = this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'expired_missed', '已超过守约有效期，静默失效。', nowIso,
      );
      return this.#result('expired_missed', {
        commitment: expired, withdrawnOfferIds, reason: '已错过守约有效窗口。',
      });
    }
    if (!trigger.evidence.readable) {
      const reason = trigger.evidence.reason?.trim() || '所需材料当前不可读。';
      const unverifiable = this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'unverifiable', reason, nowIso,
      );
      return this.#result('unverifiable', {
        commitment: unverifiable, withdrawnOfferIds, reason,
      });
    }
    if (signal?.aborted) {
      return this.#result('aborted', { commitment, withdrawnOfferIds, reason: '主动提醒已中止。' });
    }
    if (this.#atDailyCap(settings)) {
      return this.#result('daily_cap', {
        commitment, withdrawnOfferIds, reason: '今日主动提醒预算已用完。',
      });
    }

    this.#recordAttempt();
    const prompt = this.#commitmentPrompt(commitment, trigger);
    let rawText: string;
    try {
      const response = await this.#model.completeJson({
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.userPrompt,
        signal: signal ?? new AbortController().signal,
        usageTag: 'proactivity:gate',
      });
      rawText = response.rawText;
    } catch (error) {
      if (signal?.aborted) {
        return this.#result('aborted', {
          commitment, withdrawnOfferIds, modelCalls: 1, reason: '主动提醒已中止。',
        });
      }
      return this.#result('failed', {
        commitment, withdrawnOfferIds, modelCalls: 1,
        reason: slice(`守约判定失败：${errorMessage(error)}`, 1000),
      });
    }
    if (signal?.aborted) {
      return this.#result('aborted', {
        commitment, withdrawnOfferIds, modelCalls: 1, reason: '主动提醒已中止。',
      });
    }
    if (!this.#settings().enabled) {
      return this.#result('disabled', {
        commitment, withdrawnOfferIds, modelCalls: 1, reason: '主动提醒已关闭。',
      });
    }
    // The gate call is the only await: never write a verdict over a commitment the user cancelled
    // (or changed) while inference was in flight.
    const current = this.#store.proactivity.commitment(commitment.id);
    if (!current || current.status !== 'pending' || current.updatedAt !== commitment.updatedAt) {
      return this.#result('aborted', {
        commitment: current, withdrawnOfferIds, modelCalls: 1, reason: '守约在判定期间已发生变化。',
      });
    }

    let verdict;
    try {
      verdict = commitmentVerdictSchema.parse(extractJson(rawText));
    } catch (error) {
      const reason = slice(`模型判定结果无法解析：${errorMessage(error)}`, 1000);
      const unverifiable = this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'unverifiable', reason, this.#nowIso(),
      );
      return this.#result('unverifiable', {
        commitment: unverifiable, withdrawnOfferIds, modelCalls: 1, reason,
      });
    }

    if (verdict.outcome === 'resolved') {
      const resolved = this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'resolved_silently', verdict.summary, this.#nowIso(),
      );
      return this.#result('resolved_silently', {
        commitment: resolved, withdrawnOfferIds, modelCalls: 1, reason: verdict.summary,
      });
    }
    if (verdict.outcome === 'unverifiable') {
      const reason = slice(verdict.reason ?? verdict.summary, 1000);
      const unverifiable = this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'unverifiable', reason, this.#nowIso(),
      );
      return this.#result('unverifiable', {
        commitment: unverifiable, withdrawnOfferIds, modelCalls: 1, reason,
      });
    }

    const now = this.#clock.now();
    const expiresAt = new Date(Math.min(
      new Date(commitment.expiresAt).getTime(), now.getTime() + OFFER_TTL_MS,
    )).toISOString();
    const actions: OfferAction[] = [];
    if (commitment.taskId) {
      actions.push({ id: 'open', label: '查看相关任务', kind: 'open_workbench', taskId: commitment.taskId });
    }
    actions.push({
      id: 'ask', label: '继续核对', kind: 'dispatch_home',
      prompt: slice(`守约复查：${commitment.summary}。条件：${commitment.condition}。判定：${verdict.summary}`, 4000),
    });
    const offer = this.#store.proactivity.transaction(() => {
      const record = this.#store.proactivity.insertOffer({
        id: randomUUID(), sourceKind: 'commitment_due',
        dedupKey: `commitment_due:${commitment.id}`,
        evidenceFingerprint: trigger.evidence.fingerprint?.trim()
          || `commitment:${commitment.id}:${commitment.updatedAt}`,
        category: defaultCategory('commitment_due'),
        taskId: commitment.taskId,
        title: slice(commitment.summary, 160),
        reason: slice(verdict.summary, 2000),
        preview: slice(commitment.condition, 2000),
        actions,
        invalidation: {
          expiresAt,
          boundTaskId: commitment.taskId,
          boundRunId: commitment.taskId ? this.#latestRunId(commitment.taskId) : null,
          boundAttentionId: commitment.taskId ? this.#linkedAttentionId(commitment.taskId) : null,
          boundCommitmentId: commitment.id,
        },
        status: 'active', expiresAt, surfacedAt: now.toISOString(), respondedAt: null,
        createdAt: now.toISOString(),
      });
      this.#store.proactivity.updateCommitmentStatus(
        commitment.id, 'offered', verdict.summary, this.#nowIso(),
      );
      return record;
    });
    const offered = this.#store.proactivity.commitment(commitment.id);
    return this.#result('offer_created', {
      offers: [offer], commitment: offered, withdrawnOfferIds, modelCalls: 1,
    });
  }

  #commitmentPrompt(commitment: CommitmentRecord, trigger: CommitmentDueTrigger) {
    const summary = trigger.evidence.summary?.trim() || '（无摘要）';
    const systemPrompt = [
      '你是 WALLA 的一次性守约核查器。只判断给出的只读证据是否已经让守约条件不再成立。',
      '只输出严格 JSON，不要 Markdown：',
      '{"outcome":"resolved"|"needs_offer"|"unverifiable","summary":"不超过120字的结论","reason":"可选原因"}',
      'resolved = 条件已满足，可以静默归档；needs_offer = 仍需要用户决定；',
      'unverifiable = 证据不足或不可读，绝不能当成已解决。不要提出执行写操作。',
    ].join('\n');
    const userPrompt = slice([
      `守约：${commitment.summary}`,
      `条件：${commitment.condition}`,
      `检查时间：${commitment.checkAt}`,
      `只读证据：${summary}`,
      trigger.evidence.reason ? `证据限制：${trigger.evidence.reason}` : '',
    ].filter(Boolean).join('\n'), MAX_PROMPT_CHARS);
    return { systemPrompt, userPrompt };
  }

  listActiveState(): ProactivityActiveState {
    this.#sweep();
    return this.#state();
  }

  respondToOffer(id: string, action: OfferResponseAction): RespondToOfferResult {
    this.#sweep();
    const parsed = offerResponseActionSchema.safeParse(action);
    if (!parsed.success) return this.#failure('invalid_action', '提醒操作无效。');
    const offer = this.#store.proactivity.offer(id);
    if (!offer) return this.#failure('not_found', '找不到这条主动提醒。');
    if (offer.status !== 'active') return this.#failure('not_active', '这条主动提醒已经结束。');
    const nowIso = this.#nowIso();
    const command = parsed.data;
    switch (command.kind) {
      case 'accept': {
        const selected = offer.actions.find(item => item.id === command.actionId);
        if (!selected) return this.#failure('invalid_action', '这条提醒没有该动作。');
        const intent = this.#dispatchIntent(offer, selected);
        if (!intent) return this.#failure('invalid_action', '该动作缺少可路由的任务目标。');
        const updated = this.#store.proactivity.updateOfferStatus(offer.id, 'accepted', nowIso);
        if (!updated) return this.#failure('not_active', '这条主动提醒已经结束。');
        return this.#respond(updated, 'accept', { intent });
      }
      case 'refine': {
        if (command.actionId && !offer.actions.some(item => item.id === command.actionId)) {
          return this.#failure('invalid_action', '这条提醒没有该动作。');
        }
        // Refine is not a decision: leave respondedAt null so cooldown stays clean.
        const updated = this.#store.proactivity.updateOfferStatus(offer.id, 'active', null);
        return updated ? this.#respond(updated, 'refine') : this.#failure('not_active', '这条主动提醒已经结束。');
      }
      case 'ignore': {
        // Ignore only quiets the popup: active offer, no mute, no cooldown penalty.
        const updated = this.#store.proactivity.updateOfferStatus(offer.id, 'active', null);
        return updated ? this.#respond(updated, 'ignore') : this.#failure('not_active', '这条主动提醒已经结束。');
      }
      case 'dismissOnce': {
        const updated = this.#store.proactivity.updateOfferStatus(offer.id, 'dismissed', nowIso);
        return updated
          ? this.#respond(updated, 'dismissOnce')
          : this.#failure('not_active', '这条主动提醒已经结束。');
      }
      case 'muteCategory': {
        // Withdraw without dismissOnce fingerprint suppression or cooldown: while the rule is
        // active gate 1 blocks matching triggers; after expiry/revoke the same evidence may resurface.
        const result = this.#store.proactivity.transaction(() => {
          const updated = this.#store.proactivity.updateOfferStatus(offer.id, 'withdrawn', null);
          if (!updated) return null;
          const mute = this.#store.proactivity.createMute({
            scopeKind: command.scopeKind,
            scopeKey: command.scopeKey,
            label: command.label,
            durationHours: command.durationHours ?? null,
          }, new Date(nowIso));
          return { updated, mute };
        });
        if (!result) return this.#failure('not_active', '这条主动提醒已经结束。');
        return this.#respond(result.updated, 'muteCategory', { mute: result.mute });
      }
    }
  }

  #dispatchIntent(offer: OfferRecord, action: OfferAction): OfferDispatchIntent | null {
    if (action.kind === 'open_workbench') {
      const taskId = action.taskId ?? offer.taskId;
      if (!taskId) return null;
      return { kind: 'open_workbench', taskId, offerId: offer.id, actionLabel: action.label };
    }
    const prompt = action.prompt?.trim() || offer.preview.trim() || offer.reason;
    const taskId = action.taskId ?? offer.taskId ?? undefined;
    return {
      kind: action.kind,
      ...(taskId ? { taskId } : {}),
      prompt,
      sourceOfferId: offer.id,
      actionLabel: action.label,
    };
  }
}

export function createProactivityModule(deps: ProactivityModuleDeps): ProactivityModule {
  return new ProactivityModuleCore(deps);
}

/**
 * The one cancellation path shared by the Home tool and the workbench IPC. The store transition
 * only accepts pending/offered rows; the module sweep then withdraws any Offer bound to it.
 */
export function cancelProactivityCommitment(input: {
  store: Pick<Store, 'proactivity'>;
  proactivity: Pick<ProactivityModule, 'listActiveState'>;
  commitmentId: string;
  nowIso?: string;
}): CommitmentRecord {
  if (!input.store.proactivity.commitment(input.commitmentId)) {
    throw new UserError('找不到这条守约。', 404);
  }
  const updated = input.store.proactivity.cancelCommitment(
    input.commitmentId,
    '用户取消了这次守约。',
    input.nowIso ?? new Date().toISOString(),
  );
  if (!updated) throw new UserError('这条守约已经结束，无法取消。', 409);
  // Deterministic sweep withdraws any offer that was bound to this commitment.
  input.proactivity.listActiveState();
  return updated;
}
