import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { InterventionCoordinator, type ApprovalDecision } from '../src/core/intervention-coordinator.ts';
import { UserError, planSchema, userRequestSchema, type AgentEvent } from '../src/storage/domain.ts';
import type { AgentRecords } from '../src/storage/agent-store.ts';
import type { AgentStoredEvent, PeerResult } from '../src/core/agent-contract.ts';

type SessionSlot = { taskId: string; sessionId: string; runId: string };

const SLOTS: SessionSlot[] = [
  { taskId: 'task-1', sessionId: 'session-1', runId: 'run-1' },
  { taskId: 'task-2', sessionId: 'session-2', runId: 'run-2' },
  { taskId: 'home-1', sessionId: 'session-home', runId: 'run-home' },
];

type Act =
  | { op: 'request_approval'; slot: number }
  | { op: 'answer_approval'; slot: number; id: string; approved: boolean }
  | { op: 'request_plan'; slot: number; change: 'initial' | 'minor' }
  | { op: 'answer_plan'; slot: number; id: string; accepted: boolean }
  | { op: 'request_input'; slot: number }
  | { op: 'answer_input'; slot: number; id: string }
  | { op: 'cancel_pending'; slot: number }
  | { op: 'reject_session'; slot: number }
  | { op: 'crash_recover'; slot: number };

type Reply =
  | { ok: true; op: Act['op']; id?: string }
  | { ok: false; op: Act['op']; status?: number; message: string };

interface Snap {
  waitingBySession: Record<string, boolean>;
  pausedBySession: Record<string, boolean>;
  pendingApprovalIdsBySession: Record<string, string[]>;
  liveSeqs: number[];
  liveKeys: string[];
  monotonicViolations: number;
  settledCounts: Record<string, number>;
  terminalEventCounts: Record<string, number>;
  approvalIds: Array<{ slot: number; id: string }>;
  planIds: Array<{ slot: number; id: string }>;
  inputIds: Array<{ slot: number; id: string }>;
  resumedCount: number;
}

interface State {
  nextId: number;
}

class Harness {
  coordinator: InterventionCoordinator;
  events: AgentStoredEvent[] = [];
  paused = new Map<string, boolean>();
  settledCounts: Record<string, number> = {};
  approvalIds: Array<{ slot: number; id: string }> = [];
  planIds: Array<{ slot: number; id: string }> = [];
  inputIds: Array<{ slot: number; id: string }> = [];
  resumedCount = 0;
  lastMaxSeq = 0;
  monotonicViolations = 0;
  private idSeq = 0;

  private nextUuid(kind: '8001' | '8002' | '8003' | '8004'): string {
    this.idSeq += 1;
    return `00000000-0000-4000-${kind}-${String(this.idSeq).padStart(12, '0')}`;
  }

  constructor() {
    let seq = 0;
    const agents = {
      event: (agentId: string, runId: string | null, event: AgentEvent) => {
        seq += 1;
        this.events.push({ ...event, id: seq, agentId, runId, at: '2026-12-11T00:00:00.000Z' });
      },
      pending: (sessionIds?: string[]) => {
        const allow = sessionIds ? new Set(sessionIds) : null;
        const seen = new Set<string>();
        const pending: AgentStoredEvent[] = [];
        for (let i = this.events.length - 1; i >= 0; i -= 1) {
          const event = this.events[i]!;
          if (allow && !allow.has(event.agentId)) continue;
          const key = event.interaction
            ? `request:${event.agentId}:${event.interaction.requestId}`
            : event.plan ? `plan:${event.agentId}:${event.plan.planId}:${event.plan.revision}`
            : event.approval ? `approval:${event.agentId}:${event.approval.approvalId}` : null;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          if (event.interaction?.phase === 'requested' || event.plan?.phase === 'proposed'
            || event.approval?.phase === 'requested') pending.push(event);
        }
        return pending.reverse();
      },
      transaction: <T>(fn: () => T) => fn(),
    } as unknown as AgentRecords;

    this.coordinator = new InterventionCoordinator({
      agents,
      active: sessionId => ({
        pause: () => { this.paused.set(sessionId, true); },
        resume: () => { this.paused.set(sessionId, false); },
      }),
      taskTarget: () => {},
      assertWritable: () => {},
      hasExecuting: () => false,
      markAction: () => {},
      resume: () => () => { this.resumedCount += 1; },
      onChange: () => {},
    });
  }

  private track(id: string, promise: Promise<ApprovalDecision | PeerResult>) {
    const record = () => {
      this.settledCounts[id] = (this.settledCounts[id] ?? 0) + 1;
    };
    promise.then(record, record);
  }

  private checkMonotonicNewSeq() {
    const live = this.coordinator.liveInterventions();
    const newest = live.at(-1);
    if (newest) {
      if (newest.arrivalSeq <= this.lastMaxSeq) this.monotonicViolations += 1;
      this.lastMaxSeq = Math.max(this.lastMaxSeq, newest.arrivalSeq);
    }
  }

  async apply(action: Act): Promise<Reply> {
    try {
      const ctx = SLOTS[action.slot]!;
      if (action.op === 'request_approval') {
        const id = this.nextUuid('8001');
        const promise = this.coordinator.awaitApproval(ctx, {
          approvalId: id,
          capability: 'desktop_click',
          actionSummary: `点击 ${id}`,
          targetApp: 'Notes',
          targetElement: '删除',
          riskReason: '不可逆删除',
        });
        this.approvalIds.push({ slot: action.slot, id });
        this.track(id, promise);
        this.checkMonotonicNewSeq();
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_approval') {
        this.coordinator.answerApproval({
          taskId: ctx.taskId, sessionId: ctx.sessionId, approvalId: action.id, approved: action.approved,
        });
        await Promise.resolve();
        return { ok: true, op: action.op, id: action.id };
      }
      if (action.op === 'request_plan') {
        const id = this.nextUuid(action.change === 'minor' ? '8003' : '8002');
        const plan = planSchema.parse({
          planId: id,
          revision: 1,
          change: action.change,
          summary: `方案 ${id}`,
          details: '详情',
          reason: '原因',
          basis: '依据',
          phase: 'proposed',
        });
        const promise = this.coordinator.awaitPlan(ctx, plan);
        if (action.change !== 'minor') {
          this.planIds.push({ slot: action.slot, id });
          this.checkMonotonicNewSeq();
        }
        this.track(id, promise);
        await Promise.resolve();
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_plan') {
        this.coordinator.answerPlan({
          taskId: ctx.taskId, sessionId: ctx.sessionId, planId: action.id, revision: 1, accepted: action.accepted,
        });
        await Promise.resolve();
        return { ok: true, op: action.op, id: action.id };
      }
      if (action.op === 'request_input') {
        const id = this.nextUuid('8004');
        const request = userRequestSchema.parse({
          requestId: id,
          kind: 'input',
          prompt: `请输入 ${id}`,
        });
        const promise = this.coordinator.awaitUserInput(ctx, request);
        this.inputIds.push({ slot: action.slot, id });
        this.track(id, promise);
        this.checkMonotonicNewSeq();
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_input') {
        this.coordinator.answerRequest({
          taskId: ctx.taskId, sessionId: ctx.sessionId, requestId: action.id, answer: { text: '已确认' },
        });
        await Promise.resolve();
        return { ok: true, op: action.op, id: action.id };
      }
      if (action.op === 'cancel_pending') {
        this.coordinator.cancelPending(ctx.sessionId, { reason: 'stopped' });
        await Promise.resolve();
        return { ok: true, op: action.op };
      }
      if (action.op === 'reject_session') {
        this.coordinator.rejectSession(ctx.sessionId, new UserError('stopped'));
        await Promise.resolve();
        return { ok: true, op: action.op };
      }
      this.coordinator.cancelRecoveredPending(ctx.sessionId);
      this.coordinator.cancelRecoveredApprovals(ctx.sessionId);
      await Promise.resolve();
      return { ok: true, op: action.op };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return {
        ok: false,
        op: action.op,
        status: error.status,
        message: error.message,
      };
    }
  }

  snapshot(): Snap {
    const terminalEventCounts: Record<string, number> = {};
    const seen = new Set<string>();
    const pendingApprovalIdsBySession: Record<string, string[]> = {};
    for (const slot of SLOTS) pendingApprovalIdsBySession[slot.sessionId] = [];

    for (const event of this.events) {
      if (event.approval && event.approval.phase !== 'requested') {
        const k = `approval:${event.approval.approvalId}`;
        terminalEventCounts[k] = (terminalEventCounts[k] ?? 0) + 1;
      }
      if (event.plan && event.plan.phase !== 'proposed') {
        const k = `plan:${event.plan.planId}`;
        terminalEventCounts[k] = (terminalEventCounts[k] ?? 0) + 1;
      }
      if (event.interaction && event.interaction.phase !== 'requested') {
        const k = `input:${event.interaction.requestId}`;
        terminalEventCounts[k] = (terminalEventCounts[k] ?? 0) + 1;
      }
    }

    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      const event = this.events[i]!;
      if (event.approval) {
        const k = `approval:${event.approval.approvalId}`;
        if (!seen.has(k)) {
          seen.add(k);
          if (event.approval.phase === 'requested') {
            pendingApprovalIdsBySession[event.agentId]?.push(event.approval.approvalId);
          }
        }
      }
    }

    const waitingBySession: Record<string, boolean> = {};
    const pausedBySession: Record<string, boolean> = {};
    for (const slot of SLOTS) {
      waitingBySession[slot.sessionId] = this.coordinator.isSessionWaiting(slot.sessionId);
      pausedBySession[slot.sessionId] = this.paused.get(slot.sessionId) ?? false;
    }
    const live = this.coordinator.liveInterventions();

    return {
      waitingBySession,
      pausedBySession,
      pendingApprovalIdsBySession,
      liveSeqs: live.map(item => item.arrivalSeq),
      liveKeys: live.map(item => item.interventionKey),
      monotonicViolations: this.monotonicViolations,
      settledCounts: { ...this.settledCounts },
      terminalEventCounts,
      approvalIds: [...this.approvalIds],
      planIds: [...this.planIds],
      inputIds: [...this.inputIds],
      resumedCount: this.resumedCount,
    };
  }
}

const coordinatorHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, State, { coordinator: typeof coordinatorHost }>({
  id: 'intervention-coordinator-full',
  maxSteps: 16,
  concurrency: 2,
  hosts: { coordinator: coordinatorHost },
  state: () => ({ nextId: 0 }),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.coordinator;
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'request_approval', slot: 0 }, 2),
      choice<Act>({ op: 'request_approval', slot: 1 }, 2),
      choice<Act>({ op: 'request_approval', slot: 2 }, 2),
      choice<Act>({ op: 'request_plan', slot: 0, change: 'initial' }, 2),
      choice<Act>({ op: 'request_plan', slot: 1, change: 'minor' }, 1),
      choice<Act>({ op: 'request_input', slot: 1 }, 2),
      choice<Act>({ op: 'request_input', slot: 2 }, 1),
      choice<Act>({ op: 'cancel_pending', slot: 0 }, 1),
      choice<Act>({ op: 'cancel_pending', slot: 1 }, 1),
      choice<Act>({ op: 'reject_session', slot: 0 }, 1),
      choice<Act>({ op: 'reject_session', slot: 2 }, 1),
      choice<Act>({ op: 'crash_recover', slot: 0 }, 1),
    ];
    for (const target of snap.approvalIds.slice(-3)) {
      list.push(choice<Act>({ op: 'answer_approval', slot: target.slot, id: target.id, approved: true }, 2));
      list.push(choice<Act>({ op: 'answer_approval', slot: target.slot, id: target.id, approved: false }, 1));
    }
    for (const target of snap.planIds.slice(-2)) {
      list.push(choice<Act>({ op: 'answer_plan', slot: target.slot, id: target.id, accepted: true }, 2));
    }
    for (const target of snap.inputIds.slice(-2)) {
      list.push(choice<Act>({ op: 'answer_input', slot: target.slot, id: target.id }, 2));
    }
    return list;
  },
  act(w, action) {
    w.hosts.coordinator.send(action);
  },
  check(w) {
    const snap = w.snapshots.coordinator;
    for (const slot of SLOTS) {
      const waiting = snap.waitingBySession[slot.sessionId] ?? false;
      const paused = snap.pausedBySession[slot.sessionId] ?? false;
      expect(paused, `pause-resume-balanced:${slot.sessionId}`).toEqual(waiting);
      if (!waiting) {
        expect(snap.pendingApprovalIdsBySession[slot.sessionId], `no-dangling-approvals:${slot.sessionId}`).toEqual([]);
      }
    }
    expect(snap.monotonicViolations, 'monotonic-arrival-seq').toEqual(0);
    for (let i = 1; i < snap.liveSeqs.length; i += 1) {
      assert(snap.liveSeqs[i]! > snap.liveSeqs[i - 1]!, 'live-fifo-strictly-ascending', JSON.stringify(snap.liveSeqs));
    }
    for (const [id, count] of Object.entries(snap.settledCounts)) {
      assert(count <= 1, 'no-double-settle', `${id} settled ${count} times`);
    }
    for (const [key, count] of Object.entries(snap.terminalEventCounts)) {
      assert(count <= 1, 'unique-terminal-event', `${key} emitted ${count} terminal events`);
    }
  },
});
