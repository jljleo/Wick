import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { Store } from '../src/storage/store.ts';
import { createCognitionModule } from '../src/core/cognition-module.ts';
import { cognitionSettingsSchema, type CognitionSettings } from '../src/core/cognition-settings.ts';
import type {
  ClockPort, DreamRunReport, ModelInferencePort, SystemPowerPort,
} from '../src/core/cognition-contract.ts';

const MODEL = { provider: 'fixture', model: 'cognition', thinkingLevel: 'medium' as const };
const TOPICS = ['alpha 偏好', 'beta 偏好', 'gamma 偏好', 'delta 偏好'] as const;

type Act =
  | { op: 'remember'; topic: number; scope: 'global' | 'project' | 'temporary' }
  | { op: 'correct'; id: string; expectedVersion: number; topic: number }
  | { op: 'retract'; id: string; expectedVersion: number }
  | { op: 'retract_topic'; topic: number }
  | { op: 'track'; summary: 'A' | 'B' }
  | { op: 'resolve'; id: string; expectedVersion: number; status: 'resolved' | 'cancelled' }
  | { op: 'set_enabled'; enabled: boolean }
  | { op: 'build_context'; maxCodePoints: number }
  | { op: 'dream_add'; topic: number }
  | { op: 'dream_narrow'; id: string; expectedVersion: number }
  | { op: 'dream_empty' };

type Reply = {
  ok: boolean;
  op: Act['op'];
  code?: string;
  itemId?: string;
  version?: number;
  activeDelta: number;
  report?: DreamRunReport;
};

interface Snap {
  preferences: Array<{ id: string; version: number; content: string; origin: string; scope: string; condition: string }>;
  attentions: Array<{ id: string; version: number; summary: string }>;
  appliedIds: string[];
  contextLength: number;
  lastMax: number;
  tombstoneCount: number;
  enabled: boolean;
  lastReply: Reply;
  lastReport: DreamRunReport | null;
  lastDreamCandidate: string | null;
  lastDreamBeforeInferredIds: string[];
  retractedIds: string[];
  expectedExplicit: Array<[string, { topic: number; version: number }]>;
}

class ScriptedModel implements ModelInferencePort {
  next = JSON.stringify({ memories: [], summary: '' });
  calls = 0;
  async completeJson() {
    this.calls += 1;
    return { rawText: this.next };
  }
}

class Harness {
  dir: string;
  store: Store;
  module: ReturnType<typeof createCognitionModule>;
  settings: CognitionSettings;
  model = new ScriptedModel();
  sessionId = '';
  retractedIds = new Set<string>();
  expectedExplicit = new Map<string, { topic: number; version: number }>();
  lastReply: Reply = { ok: true, op: 'build_context', activeDelta: 0 };
  lastReport: DreamRunReport | null = null;
  lastDreamCandidate: string | null = null;
  lastDreamBeforeInferredIds: string[] = [];
  lastMax = 700;
  private messageSeq = 0;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'walla-cognition-tear-'));
    this.store = new Store(join(this.dir, 'tasks.sqlite'));
    this.settings = cognitionSettingsSchema.parse({ version: 1, maxDreamsPerDay: 6 });
    const clock: ClockPort = { now: () => new Date('2026-12-13T08:00:00.000Z') };
    const power: SystemPowerPort = {
      snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }),
      onInterrupt: () => () => {},
    };
    this.module = createCognitionModule({
      store: this.store,
      clock,
      power,
      model: this.model,
      settings: () => this.settings,
    });
    const { session } = this.store.workspace.createTask({ title: '认知 TEAR', model: MODEL });
    this.sessionId = session.id;
    this.addMessage('起点');
  }

  close() {
    this.store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  private addMessage(text: string) {
    this.messageSeq += 1;
    const run = this.store.agents.startTurn(this.sessionId, `${text} ${this.messageSeq}`, null);
    this.store.agents.finishTurn(this.sessionId, run.id, 'succeeded', '收到', null);
  }

  private activeIds() {
    return new Set(this.module.inspect().preferences.map(item => item.id));
  }

  async apply(action: Act): Promise<Reply> {
    const reply = await this.run(action);
    this.lastReply = reply;
    return reply;
  }

  private async run(action: Act): Promise<Reply> {
    const before = this.activeIds().size;
    const reply = (base: Omit<Reply, 'activeDelta'>): Reply => ({
      ...base, activeDelta: this.activeIds().size - before,
    });
    if (action.op === 'set_enabled') {
      this.settings = { ...this.settings, enabled: action.enabled };
      return reply({ ok: true, op: action.op });
    }
    if (action.op === 'build_context') {
      this.module.buildTurnContext({ sessionId: this.sessionId, maxCodePoints: action.maxCodePoints });
      this.lastMax = action.maxCodePoints;
      return reply({ ok: true, op: action.op });
    }
    if (action.op.startsWith('dream_')) {
      this.lastDreamBeforeInferredIds = this.module.inspect().preferences
        .filter(item => item.origin === 'inferred').map(item => item.id);
      this.addMessage('整理增量');
      if (action.op === 'dream_add') {
        const topic = action.topic;
        this.lastDreamCandidate = TOPICS[topic] ?? null;
        this.model.next = JSON.stringify({
          memories: [{ action: 'add', scope: 'global', condition: '', content: TOPICS[topic] }],
          summary: '',
        });
      } else if (action.op === 'dream_narrow') {
        this.lastDreamCandidate = null;
        this.model.next = JSON.stringify({
          memories: [{
            action: 'narrow', id: action.id, expectedVersion: action.expectedVersion,
            condition: '收窄', content: '收窄后的推测',
          }],
          summary: '',
        });
      } else {
        this.lastDreamCandidate = null;
        this.model.next = JSON.stringify({ memories: [], summary: '' });
      }
      this.lastReport = await this.module.consolidate(new AbortController().signal);
      return reply({ ok: true, op: action.op, report: this.lastReport });
    }
    try {
      if (action.op === 'remember') {
        const content = TOPICS[action.topic] ?? TOPICS[0];
        const result = this.module.applyUserAction({
          action: 'remember', scope: action.scope,
          scopeKey: action.scope === 'project' ? 'CodeLead' : undefined,
          condition: action.scope === 'project' ? '项目语境' : undefined,
          content,
        });
        if (result.ok && result.itemId) {
          this.expectedExplicit.set(result.itemId, { topic: action.topic, version: result.version ?? 1 });
          return reply({ ok: true, op: action.op, itemId: result.itemId, version: result.version });
        }
        return reply({ ok: result.ok, op: action.op, code: result.ok ? undefined : result.code });
      }
      if (action.op === 'correct') {
        const content = TOPICS[action.topic] ?? TOPICS[0];
        const result = this.module.applyUserAction({
          action: 'correct', id: action.id, expectedVersion: action.expectedVersion, content,
        });
        if (result.ok) {
          if (result.itemId) {
            this.expectedExplicit.set(result.itemId, {
              topic: action.topic, version: result.version ?? action.expectedVersion + 1,
            });
          }
          return reply({ ok: true, op: action.op, itemId: result.itemId, version: result.version });
        }
        return reply({ ok: false, op: action.op, code: result.code });
      }
      if (action.op === 'retract') {
        const current = this.module.inspect().preferences.find(item => item.id === action.id);
        const result = this.module.applyUserAction({
          action: 'retract', id: action.id, expectedVersion: action.expectedVersion,
          topicSummary: current?.content.slice(0, 60) ?? '撤回',
        });
        if (result.ok && current) this.retractedIds.add(current.id);
        return reply({ ok: result.ok, op: action.op, code: result.ok ? undefined : result.code });
      }
      if (action.op === 'retract_topic') {
        const content = TOPICS[action.topic] ?? TOPICS[0];
        const before = this.module.inspect().preferences.map(item => item.id);
        const result = this.module.applyUserAction({ action: 'retract', topicSummary: content });
        if (result.ok) {
          const active = new Set(this.module.inspect().preferences.map(item => item.id));
          for (const id of before) if (!active.has(id)) this.retractedIds.add(id);
        }
        return reply({ ok: result.ok, op: action.op, code: result.ok ? undefined : result.code });
      }
      if (action.op === 'track') {
        const result = this.module.applyUserAction({ action: 'track_attention', summary: action.summary });
        return reply({ ok: result.ok, op: action.op, itemId: result.ok ? result.itemId : undefined,
          version: result.ok ? result.version : undefined, code: result.ok ? undefined : result.code });
      }
      if (action.op === 'resolve') {
        const result = this.module.applyUserAction({
          action: 'resolve_attention', id: action.id,
          expectedVersion: action.expectedVersion, status: action.status,
        });
        return reply({ ok: result.ok, op: action.op, code: result.ok ? undefined : result.code });
      }
    } catch {
      return reply({ ok: false, op: action.op, code: 'exception' });
    }
    return reply({ ok: false, op: action.op, code: 'unknown' });
  }

  snapshot(): Snap {
    const inspection = this.module.inspect();
    const context = this.module.buildTurnContext({ sessionId: this.sessionId, maxCodePoints: this.lastMax });
    return {
      preferences: inspection.preferences.map(item => ({
        id: item.id, version: item.version, content: item.content,
        origin: item.origin, scope: item.scope, condition: item.condition,
      })),
      attentions: inspection.attentions.map(item => ({
        id: item.id, version: item.version, summary: item.summary,
      })),
      appliedIds: context.appliedItemIds,
      contextLength: [...(context.runtimeContextText ?? '')].length,
      lastMax: this.lastMax,
      tombstoneCount: this.store.cognition.listTombstones().length,
      enabled: this.settings.enabled,
      lastReply: this.lastReply,
      lastReport: this.lastReport,
      lastDreamCandidate: this.lastDreamCandidate,
      lastDreamBeforeInferredIds: this.lastDreamBeforeInferredIds,
      retractedIds: [...this.retractedIds],
      expectedExplicit: [...this.expectedExplicit.entries()],
    };
  }
}

const cognitionHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  close: app => app.close(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { cognition: typeof cognitionHost }>({
  id: 'cognition-dreamer-invariants',
  maxSteps: 14,
  concurrency: 2,
  hosts: { cognition: cognitionHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.cognition;
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'remember', topic: 0, scope: 'global' }, 3),
      choice<Act>({ op: 'remember', topic: 1, scope: 'project' }, 2),
      choice<Act>({ op: 'remember', topic: 2, scope: 'temporary' }, 2),
      choice<Act>({ op: 'remember', topic: 3, scope: 'global' }, 2),
      choice<Act>({ op: 'track', summary: 'A' }, 2),
      choice<Act>({ op: 'track', summary: 'B' }, 1),
      choice<Act>({ op: 'set_enabled', enabled: !snap.enabled }, 1),
      choice<Act>({ op: 'build_context', maxCodePoints: 700 }, 2),
      choice<Act>({ op: 'build_context', maxCodePoints: 60 }, 1),
      choice<Act>({ op: 'dream_empty' }, 1),
      choice<Act>({ op: 'dream_add', topic: 0 }, 1),
      choice<Act>({ op: 'dream_add', topic: 1 }, 1),
    ];
    for (const item of snap.preferences.slice(-4)) {
      const topic = TOPICS.findIndex(content => content === item.content);
      list.push(choice<Act>({ op: 'correct', id: item.id, expectedVersion: item.version, topic: Math.max(0, topic) }, 1));
      list.push(choice<Act>({ op: 'retract', id: item.id, expectedVersion: item.version }, 1));
      if (item.origin === 'inferred') {
        list.push(choice<Act>({ op: 'dream_narrow', id: item.id, expectedVersion: item.version }, 1));
      }
    }
    for (const item of snap.attentions.slice(-2)) {
      list.push(choice<Act>({ op: 'resolve', id: item.id, expectedVersion: item.version, status: 'resolved' }, 1));
      list.push(choice<Act>({ op: 'resolve', id: item.id, expectedVersion: item.version, status: 'cancelled' }, 1));
    }
    for (let topic = 0; topic < TOPICS.length; topic += 1) {
      list.push(choice<Act>({ op: 'retract_topic', topic }, 1));
    }
    return list;
  },
  act(w, action) {
    w.hosts.cognition.send(action);
  },
  check(w) {
    const snap = w.snapshots.cognition;
    const ids = snap.preferences.map(item => item.id);
    assert(new Set(ids).size === ids.length, 'unique-active-memory-ids', JSON.stringify(ids));
    for (const [id, expected] of snap.expectedExplicit) {
      const current = snap.preferences.find(item => item.id === id);
      if (!current) continue;
      assert(current.content === TOPICS[expected.topic], 'explicit-content-stable',
        `${id}: ${current.content} != ${TOPICS[expected.topic]}`);
      assert(current.version >= expected.version, 'explicit-version-monotonic', `${current.version} < ${expected.version}`);
    }
    for (const id of snap.retractedIds) {
      assert(!ids.includes(id), 'retracted-not-active', id);
    }
    const attentionIds = snap.attentions.map(item => item.id);
    const attentionSummaries = snap.attentions.map(item => item.summary);
    assert(new Set(attentionIds).size === attentionIds.length, 'unique-active-attention-ids', JSON.stringify(attentionIds));
    assert(new Set(attentionSummaries).size === attentionSummaries.length, 'unique-active-attention-summaries', JSON.stringify(attentionSummaries));
    const activeIds = new Set([...ids, ...attentionIds]);
    assert(snap.appliedIds.every(id => activeIds.has(id)), 'context-only-active-items', JSON.stringify(snap.appliedIds));
    assert(snap.contextLength <= snap.lastMax, 'context-respects-budget', `${snap.contextLength} > ${snap.lastMax}`);
    if (snap.lastReply.code === 'disabled') {
      expect(snap.lastReply.activeDelta, 'disabled-write-does-not-change-active').toEqual(0);
    }
    if (snap.lastReply.op.startsWith('dream_')
      && snap.lastReport?.discardedByTombstone && snap.lastDreamCandidate) {
      const newInferred = snap.preferences.filter(item =>
        item.origin === 'inferred' && !snap.lastDreamBeforeInferredIds.includes(item.id));
      assert(!newInferred.some(item => item.content === snap.lastDreamCandidate),
        'dream-cannot-resurrect-retracted-topic', snap.lastDreamCandidate);
    }
  },
});
