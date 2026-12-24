import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../storage/store.ts';
import { cognitionSettingsSchema, type CognitionSettings } from './cognition-settings.ts';
import {
  cognitionActionSchema, normalizeTopicText, topicFingerprint,
  type ClockPort, type CognitionActionResult, type CognitionModule,
} from './cognition-contract.ts';

const DEFAULT_MAX_CODE_POINTS = 700;
const RETRACTION_GUARD_MS = 7 * 24 * 60 * 60 * 1000;

export type CognitionModuleDeps = {
  store: Store;
  clock: ClockPort;
  settings: () => CognitionSettings;
};

const codePoints = (text: string) => [...text].length;

function truncateCodePoints(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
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

class CognitionModuleCore implements CognitionModule {
  readonly #store: Store;
  readonly #clock: ClockPort;
  readonly #settingsSource: () => CognitionSettings;

  constructor(deps: CognitionModuleDeps) {
    this.#store = deps.store;
    this.#clock = deps.clock;
    this.#settingsSource = deps.settings;
  }

  #settings(): CognitionSettings {
    return cognitionSettingsSchema.parse(this.#settingsSource());
  }

  #nowIso(): string {
    return this.#clock.now().toISOString();
  }

  #fail(code: Extract<CognitionActionResult, { ok: false }>['code'], message: string): CognitionActionResult {
    return { ok: false, code, message, snapshot: this.inspect() };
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
    maxCodePoints?: number;
  }): { runtimeContextText: string | null; appliedItemIds: string[] } {
    const sessionId = z.string().min(1).max(80).parse(input.sessionId);
    const max = z.number().int().min(1).max(4000).parse(input.maxCodePoints ?? DEFAULT_MAX_CODE_POINTS);
    if (!this.#settings().enabled) return { runtimeContextText: null, appliedItemIds: [] };
    const now = this.#clock.now();
    const nowIso = now.toISOString();
    const memories = this.#store.cognition.listActiveMemories(nowIso);
    const lines: Array<{ id: string | null; text: string }> = [];
    const guard = this.#revocationGuard(sessionId, now);
    if (guard) lines.push({ id: null, text: guard });
    for (const item of memories) {
      const condition = item.condition ? `[${item.condition}] ` : '';
      lines.push({ id: item.id, text: `- ${condition}${item.content}` });
    }

    let text = '[个人偏好]';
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
    };
  }

  applyUserAction(cmd: unknown): CognitionActionResult {
    const command = cognitionActionSchema.parse(cmd);
    if (!this.#settings().enabled) {
      return this.#fail('disabled', '请先启用个人偏好。');
    }
    const nowIso = this.#nowIso();
    switch (command.action) {
      case 'remember': {
        const duplicate = this.#store.cognition.listActiveMemories(nowIso).find(item =>
          !item.condition && !item.expiresAt && item.content === command.content);
        if (duplicate) {
          return { ok: true, itemId: duplicate.id, version: duplicate.version, snapshot: this.inspect() };
        }
        const fingerprint = topicFingerprint(command.content);
        const tombstone = this.#store.cognition.findTombstone(fingerprint);
        const insert = () => this.#store.cognition.upsertMemory({
          id: randomUUID(), scope: command.scope, content: command.content,
          origin: 'explicit', evidenceRefs: mergeRefs(command.evidenceRef),
          nowIso,
        });
        const result = tombstone
          ? this.#store.cognition.transaction(() => {
            this.#store.cognition.deleteTombstones(fingerprint);
            return insert();
          })
          : insert();
        if (!result.ok) return this.#fail(result.code, '偏好写入冲突，请刷新后重试。');
        return { ok: true, itemId: result.item.id, version: result.item.version, snapshot: this.inspect() };
      }
      case 'correct': {
        const current = this.#store.cognition.listActiveMemories(nowIso).find(item => item.id === command.id);
        if (!current) return this.#fail('not_found', '找不到这条偏好，可能已被撤回。');
        const result = this.#store.cognition.upsertMemory({
          id: current.id,
          scope: current.scope,
          content: command.content,
          origin: 'explicit',
          evidenceRefs: mergeRefs(current.evidenceRefs, command.evidenceRef),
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
    }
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
