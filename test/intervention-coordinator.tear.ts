import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { InterventionCoordinator, type ApprovalDecision } from '../src/core/intervention-coordinator.ts';
import { UserError, planSchema, userRequestSchema, type AgentEvent } from '../src/storage/domain.ts';
import type { AgentRecords } from '../src/storage/agent-store.ts';
import type { AgentStoredEvent, PeerResult } from '../src/core/agent-contract.ts';

type Act =
  | { op: 'request_approval' }
  | { op: 'answer_approval'; id: string; approved: boolean }
  | { op: 'request_plan'; change: 'initial' | 'minor' }
  | { op: 'answer_plan'; id: string; accepted: boolean }
  | { op: 'request_input' }
  | { op: 'answer_input'; id: string }
  | { op: 'cancel_pending' }
  | { op: 'reject_session' }
  | { op: 'crash_recover' };

type Reply =
  | { ok: true; op: Act['op']; id?: string }
  | { ok: false; op: Act['op']; status?: number; message: string };

interface Snap {
  waiting: boolean;
  paused: boolean;
  pendingApprovalIds: string[];
  pendingPlanIds: string[];
  pendingInputIds: string[];
  settledCounts: Record<string, number>;
  terminalEventCounts: Record<string, number>;
  approvalIds: string[];
  planIds: string[];
  inputIds: string[];
  resumedCount: number;
}

interface State {
  nextId: number;
}

const TASK_ID = 'task-1';
const SESSION_ID = 'session-1';
const RUN_ID = 'run-1';

class Harness {
  coordinator: InterventionCoordinator;
  events: AgentStoredEvent[] = [];
  paused = false;
  settledCounts: Record<string, number> = {};
  approvalIds: string[] = [];
  planIds: string[] = [];
  inputIds: string[] = [];
  resumedCount = 0;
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
      active: () => ({
        pause: () => { this.paused = true; },
        resume: () => { this.paused = false; },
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

  async apply(action: Act): Promise<Reply> {
    try {
      const ctx = { taskId: TASK_ID, sessionId: SESSION_ID, runId: RUN_ID };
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
        this.approvalIds.push(id);
        this.track(id, promise);
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_approval') {
        this.coordinator.answerApproval({
          taskId: TASK_ID, sessionId: SESSION_ID, approvalId: action.id, approved: action.approved,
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
        if (action.change !== 'minor') this.planIds.push(id);
        this.track(id, promise);
        await Promise.resolve();
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_plan') {
        this.coordinator.answerPlan({
          taskId: TASK_ID, sessionId: SESSION_ID, planId: action.id, revision: 1, accepted: action.accepted,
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
        this.inputIds.push(id);
        this.track(id, promise);
        return { ok: true, op: action.op, id };
      }
      if (action.op === 'answer_input') {
        this.coordinator.answerRequest({
          taskId: TASK_ID, sessionId: SESSION_ID, requestId: action.id, answer: { text: '已确认' },
        });
        await Promise.resolve();
        return { ok: true, op: action.op, id: action.id };
      }
      if (action.op === 'cancel_pending') {
        this.coordinator.cancelPending(SESSION_ID, { reason: 'stopped' });
        await Promise.resolve();
        return { ok: true, op: action.op };
      }
      if (action.op === 'reject_session') {
        this.coordinator.rejectSession(SESSION_ID, new UserError('stopped'));
        await Promise.resolve();
        return { ok: true, op: action.op };
      }
      this.coordinator.cancelRecoveredPending(SESSION_ID);
      this.coordinator.cancelRecoveredApprovals(SESSION_ID);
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
    const pendingApprovalIds: string[] = [];
    const pendingPlanIds: string[] = [];
    const pendingInputIds: string[] = [];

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
          if (event.approval.phase === 'requested') pendingApprovalIds.push(event.approval.approvalId);
        }
      } else if (event.plan) {
        const k = `plan:${event.plan.planId}`;
        if (!seen.has(k)) {
          seen.add(k);
          if (event.plan.phase === 'proposed') pendingPlanIds.push(event.plan.planId);
        }
      } else if (event.interaction) {
        const k = `input:${event.interaction.requestId}`;
        if (!seen.has(k)) {
          seen.add(k);
          if (event.interaction.phase === 'requested') pendingInputIds.push(event.interaction.requestId);
        }
      }
    }

    return {
      waiting: this.coordinator.isSessionWaiting(SESSION_ID),
      paused: this.paused,
      pendingApprovalIds: pendingApprovalIds.reverse(),
      pendingPlanIds: pendingPlanIds.reverse(),
      pendingInputIds: pendingInputIds.reverse(),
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
  maxSteps: 14,
  concurrency: 2,
  hosts: { coordinator: coordinatorHost },
  state: () => ({ nextId: 0 }),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.coordinator;
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'request_approval' }, 2),
      choice<Act>({ op: 'request_plan', change: 'initial' }, 2),
      choice<Act>({ op: 'request_plan', change: 'minor' }, 1),
      choice<Act>({ op: 'request_input' }, 2),
      choice<Act>({ op: 'cancel_pending' }, 2),
      choice<Act>({ op: 'reject_session' }, 2),
      choice<Act>({ op: 'crash_recover' }, 1),
    ];
    for (const target of snap.approvalIds.slice(-2)) {
      list.push(choice<Act>({ op: 'answer_approval', id: target, approved: true }, 2));
      list.push(choice<Act>({ op: 'answer_approval', id: target, approved: false }, 1));
    }
    for (const target of snap.planIds.slice(-2)) {
      list.push(choice<Act>({ op: 'answer_plan', id: target, accepted: true }, 2));
    }
    for (const target of snap.inputIds.slice(-2)) {
      list.push(choice<Act>({ op: 'answer_input', id: target }, 2));
    }
    return list;
  },
  act(w, action) {
    w.hosts.coordinator.send(action);
  },
  check(w) {
    const snap = w.snapshots.coordinator;
    expect(snap.paused, 'pause-resume-balanced').toEqual(snap.waiting);
    if (!snap.waiting) {
      expect(snap.pendingApprovalIds, 'no-dangling-approvals').toEqual([]);
    }
    for (const [id, count] of Object.entries(snap.settledCounts)) {
      assert(count <= 1, 'no-double-settle', `${id} settled ${count} times`);
    }
    for (const [key, count] of Object.entries(snap.terminalEventCounts)) {
      assert(count <= 1, 'unique-terminal-event', `${key} emitted ${count} terminal events`);
    }
  },
});
