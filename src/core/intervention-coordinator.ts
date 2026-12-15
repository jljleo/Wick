import { UserError, userAnswerSchema } from '../storage/domain.ts';
import type { ApprovalEvent, GrantScope, PlanEvent, UserAnswer, UserRequest } from '../storage/domain.ts';
import type { AgentRecords } from '../storage/agent-store.ts';
import type { PeerResult } from './agent-contract.ts';

// `approval` gates risky desktop/file actions inside a Run; it never resumes a crashed Turn.
export type InterventionKind = 'plan' | 'user_input' | 'approval';
export type InterventionContext = { taskId: string; sessionId: string; runId: string };

export type ApprovalDecision = { approved: boolean; grantScope?: GrantScope; cancelled?: boolean; reason?: string };

type WaiterResult = PeerResult | ApprovalDecision;

export type LiveInterventionSnapshot = {
  taskId: string;
  sessionId: string;
  runId: string;
  kind: InterventionKind;
  arrivalSeq: number;
  occurredAt: string;
  interventionKey: string;
  summary: string;
};

type Waiter = InterventionContext & {
  kind: InterventionKind;
  arrivalSeq: number;
  occurredAt: string;
  interventionKey: string;
  summary: string;
  plan: PlanEvent | null;
  request: UserRequest | null;
  approval: ApprovalEvent | null;
  resolve: (result: WaiterResult) => void;
  reject: (error: Error) => void;
};

export type InterventionDeps = {
  agents: AgentRecords;
  active: (sessionId: string) => { pause(): void; resume(): void } | undefined;
  taskTarget: (taskId: string, sessionId: string) => void;
  assertWritable: (taskId: string) => void;
  hasExecuting: (sessionId: string) => boolean;
  markAction: (sessionId: string, action: string) => void;
  /** Prepares the resumed Run inside the caller's transaction and returns the deferred scheduler kick. */
  resume: (input: { sessionId: string; text: string }) => () => void;
  onChange: (urgent: boolean) => void;
  /** A Run entered a blocking wait and releases its execution lane. */
  onWaiting?: (sessionId: string) => void;
};

/**
 * Single owner of Plan / Input / Approval lifecycles: one blocking-wait state machine,
 * one place that answers, rejects, cancels and recovers human interventions.
 */
export class InterventionCoordinator {
  #deps: InterventionDeps;
  #waiting = new Map<string, Waiter>();
  #nextArrivalSeq = 0;

  constructor(deps: InterventionDeps) {
    this.#deps = deps;
  }

  isSessionWaiting(sessionId: string): boolean {
    for (const waiter of this.#waiting.values()) if (waiter.sessionId === sessionId) return true;
    return false;
  }

  /** Returns all currently live blocking interventions sorted strictly oldest-first by arrivalSeq. */
  liveInterventions(): LiveInterventionSnapshot[] {
    return [...this.#waiting.values()]
      .sort((left, right) => left.arrivalSeq - right.arrivalSeq)
      .map(waiter => ({
        taskId: waiter.taskId,
        sessionId: waiter.sessionId,
        runId: waiter.runId,
        kind: waiter.kind,
        arrivalSeq: waiter.arrivalSeq,
        occurredAt: waiter.occurredAt,
        interventionKey: waiter.interventionKey,
        summary: waiter.summary,
      }));
  }

  // A minor revision is recorded and accepted immediately; only blocking plans register a waiter.
  awaitPlan(ctx: InterventionContext, plan: PlanEvent): Promise<PeerResult> {
    if (plan.change === 'minor') {
      const accepted = { ...plan, phase: 'accepted' as const };
      this.#deps.agents.event(ctx.sessionId, ctx.runId, {
        kind: 'change', text: `方案 ${accepted.revision} 已记录`, exitCode: null, plan: accepted,
      });
      return Promise.resolve({ kind: 'plan', planId: accepted.planId, revision: accepted.revision, accepted: true });
    }
    return this.#wait<PeerResult>(`${ctx.sessionId}:${plan.planId}:${plan.revision}`, { ...ctx, kind: 'plan', plan, request: null, approval: null });
  }

  awaitUserInput(ctx: InterventionContext, request: UserRequest): Promise<PeerResult> {
    return this.#wait<PeerResult>(`${ctx.sessionId}:${request.requestId}`, { ...ctx, kind: 'user_input', plan: null, request, approval: null });
  }

  /** Blocks the current action on a human decision; rejection returns to the model instead of killing the Task. */
  awaitApproval(ctx: InterventionContext, approval: Omit<ApprovalEvent, 'phase'>): Promise<ApprovalDecision> {
    return this.#wait<ApprovalDecision>(`${ctx.sessionId}:approval:${approval.approvalId}`, {
      ...ctx, kind: 'approval', plan: null, request: null, approval: { ...approval, phase: 'requested' },
    });
  }

  /** 调度失败时 Run 已由 Workbench 收敛为 failed 并发出事件，调用方不应再收到半提交错误。 */
  #kick(schedule: (() => void) | null | undefined) {
    try {
      schedule?.();
    } catch { /* failure already recorded on the Run */ }
  }

  answerPlan(input: { taskId: string; sessionId: string; planId: string; revision: number; accepted: boolean }) {
    this.#deps.taskTarget(input.taskId, input.sessionId);
    this.#deps.assertWritable(input.taskId);
    const live = this.#waiting.get(`${input.sessionId}:${input.planId}:${input.revision}`);
    const persisted = live ? undefined : this.#resumePoint(input.sessionId,
      event => event.plan?.planId === input.planId && event.plan.revision === input.revision,
      '找不到等待处理的方案或版本已失效。', event => event.plan !== undefined);
    const source = live?.plan ?? persisted!.plan!;
    const plan = { ...source, phase: input.accepted ? 'accepted' as const : 'rejected' as const };
    const resumeText = `应用恢复后处理此前未确认方案。用户已${input.accepted ? '确认' : '拒绝'} PlanId=${plan.planId} revision=${plan.revision}。\n方案摘要：${plan.summary}\n方案详情：${plan.details}\n请在同一任务中基于保存的会话和当前页面状态继续；若方案被拒绝，不得按旧方案执行。如仍需人工，请生成新的结构化请求。`;
    // 终态事件与接续 Run 的 startTurn 必须一起提交：只写一半就会出现“回答已记录但没有执行”或“执行了但回答丢失”。
    const schedule = this.#deps.agents.transaction(() => {
      const kick = live ? null : this.#resume(input.sessionId, resumeText);
      this.#deps.agents.event(input.sessionId, live?.runId ?? persisted!.runId, {
        kind: input.accepted ? 'change' : 'status',
        text: input.accepted ? `方案 ${plan.revision} 已确认` : `方案 ${plan.revision} 未接受`,
        exitCode: null,
        plan,
      });
      return kick;
    });
    this.#kick(schedule);
    if (live) {
      this.#waiting.delete(`${input.sessionId}:${input.planId}:${input.revision}`);
      live.resolve({ kind: 'plan', planId: plan.planId, revision: plan.revision, accepted: input.accepted });
    }
  }

  // Approvals only resolve the live gate: a persisted request from a crashed Turn is never resumable.
  answerApproval(input: { taskId: string; sessionId: string; approvalId: string; approved: boolean; grantScope?: GrantScope }) {
    this.#deps.taskTarget(input.taskId, input.sessionId);
    this.#deps.assertWritable(input.taskId);
    const key = `${input.sessionId}:approval:${input.approvalId}`;
    const live = this.#waiting.get(key);
    if (!live?.approval) {
      const persisted = this.#deps.agents.pending([input.sessionId])
        .some(event => event.agentId === input.sessionId && event.approval?.approvalId === input.approvalId);
      throw new UserError(persisted ? '该审批已随应用重启失效，请重新发起。' : '找不到等待处理的审批或审批已失效。', persisted ? 409 : 404);
    }
    // A rejection never grants anything; only an approval may carry a scope, and it must be offered.
    const grantScope = input.approved ? input.grantScope : undefined;
    if (grantScope && !live.approval.grantScopeOptions?.includes(grantScope)) {
      throw new UserError('该审批不支持所选授权范围。', 400);
    }
    const phase = input.approved ? 'approved' as const : 'rejected' as const;
    this.#deps.agents.event(input.sessionId, live.runId, {
      kind: 'status',
      text: input.approved ? '高危操作已批准' : '高危操作已拒绝',
      exitCode: null,
      approval: { ...live.approval, phase, ...(grantScope ? { grantedScope: grantScope } : {}) },
    });
    this.#waiting.delete(key);
    live.resolve({ approved: input.approved, ...(grantScope ? { grantScope } : {}) });
  }

  answerRequest(input: { taskId: string; sessionId: string; requestId: string; answer: UserAnswer }) {
    this.#deps.taskTarget(input.taskId, input.sessionId);
    this.#deps.assertWritable(input.taskId);
    const live = this.#waiting.get(`${input.sessionId}:${input.requestId}`);
    const persisted = live ? undefined : this.#resumePoint(input.sessionId,
      event => event.interaction?.requestId === input.requestId,
      '找不到等待处理的人工请求或请求已失效。', event => event.interaction !== undefined);
    const answer = userAnswerSchema.parse(input.answer);
    const request = live?.request ?? persisted!.interaction!.request;
    validateAnswer(request, answer);
    let resumeText: string | null = null;
    if (!live) {
      const response = request.kind === 'questions'
        ? request.questions.flatMap(question => {
          const reply = answer.answers?.find(reply => reply.questionId === question.id);
          if (!reply) return [];
          const option = question.options.find(option => option.id === reply.optionId);
          return [`问题：${question.prompt}\n问题ID：${question.id}\n选项：${option ? `${option.label} (${option.id})` : '未选择'}\n回答：${reply.text ?? ''}`];
        }).join('\n\n')
        : JSON.stringify(answer);
      resumeText = `应用恢复后继续此前中断的人工请求。原请求：${request.prompt}\n用户已明确回答：${response}\n请在同一任务中基于保存的会话和当前页面状态继续，不要假定中断前未确认的浏览器动作已成功。如仍需人工，请生成新的结构化请求。`;
    }
    // 同上：终态事件与接续 startTurn 在同一事务提交后才调度，避免半写状态触发重复执行。
    const schedule = this.#deps.agents.transaction(() => {
      const kick = resumeText ? this.#resume(input.sessionId, resumeText) : null;
      this.#deps.agents.event(input.sessionId, live?.runId ?? persisted!.runId, {
        kind: 'status',
        text: '用户已处理人工请求',
        exitCode: null,
        interaction: { requestId: request.requestId, phase: 'answered', request, answer, reason: null },
      });
      return kick;
    });
    this.#kick(schedule);
    if (live) {
      this.#waiting.delete(`${input.sessionId}:${input.requestId}`);
      live.resolve({ kind: 'user_input', requestId: request.requestId, answer });
    }
  }

  // Pause, cancel, exit and Run completion all reject live waiters with one terminal event each.
  rejectSession(sessionId: string, error: Error) {
    for (const [key, waiter] of this.#waiting) {
      if (waiter.sessionId !== sessionId) continue;
      this.#waiting.delete(key);
      try {
        this.#terminate(waiter, error.message);
      } finally {
        waiter.reject(error);
      }
    }
  }

  // Cancels persisted pending cards too, so a stopped Run never leaves a dead intervention behind.
  cancelPending(sessionId: string, options: { runId?: string; reason?: string } = {}) {
    const reason = options.reason ?? '本次请求已停止。';
    for (const event of this.#deps.agents.pending([sessionId])) {
      if (options.runId && event.runId !== options.runId) continue;
      if (event.plan) {
        this.#deps.agents.event(sessionId, event.runId, {
          kind: 'status', text: '方案等待已取消', exitCode: null, plan: { ...event.plan, phase: 'rejected' },
        });
      } else if (event.interaction) {
        this.#deps.agents.event(sessionId, event.runId, {
          kind: 'status', text: '人工请求已取消', exitCode: null,
          interaction: { ...event.interaction, phase: 'cancelled', answer: null, reason },
        });
      } else if (event.approval) {
        this.#deps.agents.event(sessionId, event.runId, {
          kind: 'status', text: '审批等待已取消', exitCode: null,
          approval: { ...event.approval, phase: 'cancelled', reason },
        });
      }
    }
    for (const [key, waiter] of this.#waiting) {
      if (waiter.sessionId !== sessionId) continue;
      if (options.runId && waiter.runId !== options.runId) continue;
      this.#waiting.delete(key);
      if (waiter.approval) waiter.resolve({ approved: false, cancelled: true, reason });
      else waiter.reject(new UserError(reason, 409));
    }
  }

  // Crash recovery cancels every unresolved approval instead of leaving a gate that could resume work.
  cancelRecoveredApprovals(sessionId: string, reason = '应用重启后未决审批已取消。'): number {
    let cancelled = 0;
    for (const event of this.#deps.agents.pending([sessionId])) {
      if (!event.approval) continue;
      this.#deps.agents.event(sessionId, event.runId, {
        kind: 'status', text: '审批已因应用重启取消', exitCode: null,
        approval: { ...event.approval, phase: 'cancelled', reason },
      });
      cancelled++;
    }
    return cancelled;
  }

  // Crash recovery drops live waiters only: the persisted event stays the single source of truth
  // and remains answerable, so no terminal event is appended here.
  cancelRecoveredPending(sessionId: string, reason = '应用重启后待办已切回持久化状态。') {
    for (const [key, waiter] of this.#waiting) {
      if (waiter.sessionId !== sessionId) continue;
      this.#waiting.delete(key);
      waiter.reject(new UserError(reason, 409));
    }
  }

  // A persisted card stays answerable while no other Run is executing.
  #resumePoint(
    sessionId: string,
    match: (event: ReturnType<AgentRecords['pending']>[number]) => boolean,
    missing: string,
    present: (event: ReturnType<AgentRecords['pending']>[number]) => boolean,
  ) {
    const found = this.#deps.agents.pending([sessionId]).find(event => event.agentId === sessionId && match(event));
    if (!found || !present(found)) throw new UserError(missing, 409);
    if (this.#deps.hasExecuting(sessionId)) throw new UserError('已有另一项任务正在执行，请等待或先停止。', 409);
    return found;
  }

  #resume(sessionId: string, text: string): () => void {
    return this.#deps.resume({ sessionId, text });
  }

  #terminate(waiter: Waiter, reason: string) {
    if (waiter.plan) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: '方案等待已取消', exitCode: null, plan: { ...waiter.plan, phase: 'rejected' },
      });
      return;
    }
    if (waiter.approval) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: '审批等待已取消', exitCode: null,
        approval: { ...waiter.approval, phase: 'cancelled', reason },
      });
      return;
    }
    if (waiter.request) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: '人工请求已取消', exitCode: null,
        interaction: {
          requestId: waiter.request.requestId, phase: 'cancelled', request: waiter.request, answer: null, reason,
        },
      });
    }
  }

  #wait<T>(
    key: string,
    waiter: Omit<Waiter, 'resolve' | 'reject' | 'arrivalSeq' | 'occurredAt' | 'interventionKey' | 'summary'>,
  ): Promise<T> {
    if (this.#waiting.has(key)) throw new UserError('相同人工请求已经存在。', 409);
    const active = this.#deps.active(waiter.sessionId);
    if (!active) throw new UserError('当前任务已结束，不能创建人工请求。', 409);
    this.#deps.markAction(waiter.sessionId, waiter.plan ? '等待你确认方案'
      : waiter.approval ? '等待你批准高危操作' : '等待你处理请求');
    const pending = this.#deps.agents.pending([waiter.sessionId]);
    if (waiter.plan && !pending.some(event => event.runId === waiter.runId && event.plan?.planId === waiter.plan!.planId
      && event.plan.revision === waiter.plan!.revision)) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'change', text: `方案 ${waiter.plan.revision} 待确认`, exitCode: null, plan: waiter.plan,
      });
    }
    if (waiter.request && !pending.some(event => event.runId === waiter.runId
      && event.interaction?.requestId === waiter.request!.requestId)) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: 'Agent 请求人工处理', exitCode: null,
        interaction: {
          requestId: waiter.request.requestId, phase: 'requested', request: waiter.request, answer: null, reason: null,
        },
      });
    }
    if (waiter.approval && !pending.some(event => event.runId === waiter.runId
      && event.approval?.approvalId === waiter.approval!.approvalId)) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: '高危操作待批准', exitCode: null, approval: waiter.approval,
      });
    }
    const arrivalSeq = ++this.#nextArrivalSeq;
    const occurredAt = new Date().toISOString();
    const interventionKey = waiter.approval
      ? `${waiter.taskId}:approval:${waiter.approval.approvalId}`
      : waiter.request
        ? `${waiter.taskId}:request:${waiter.request.requestId}`
        : `${waiter.taskId}:plan:${waiter.plan!.planId}:${waiter.plan!.revision}`;
    const summary = waiter.approval?.actionSummary?.trim()
      || waiter.request?.prompt?.trim()
      || waiter.plan?.summary?.trim()
      || '等待你的处理。';
    active.pause();
    return new Promise<T>((resolve, reject) => {
      this.#waiting.set(key, {
        ...waiter,
        arrivalSeq,
        occurredAt,
        interventionKey,
        summary,
        resolve: resolve as unknown as (result: WaiterResult) => void,
        reject,
      });
      this.#deps.onWaiting?.(waiter.sessionId);
      this.#deps.onChange(true);
    }).finally(() => {
      this.#waiting.delete(key);
      if (!this.isSessionWaiting(waiter.sessionId)) this.#deps.active(waiter.sessionId)?.resume();
    });
  }
}

function validateAnswer(request: UserRequest, answer: UserAnswer) {
  if (request.kind === 'questions') {
    if (!answer.answers || answer.confirmed !== undefined || answer.optionId !== undefined || answer.text !== undefined) {
      throw new UserError('请逐题回答当前请求。');
    }
    const replies = new Map<string, NonNullable<UserAnswer['answers']>[number]>();
    for (const reply of answer.answers) {
      const question = request.questions.find(question => question.id === reply.questionId);
      if (!question || replies.has(reply.questionId)) throw new UserError('回答包含未知或重复的问题。');
      if (reply.optionId !== undefined && !question.options.some(option => option.id === reply.optionId)) {
        throw new UserError('请选择当前问题的有效选项。');
      }
      replies.set(reply.questionId, reply);
    }
    if (!answer.answers.some(reply => reply.optionId || reply.text?.trim())) {
      throw new UserError('请至少选择或填写一项回答，也可以说明尚未确定。');
    }
    return;
  }
  if (answer.answers !== undefined) throw new UserError('回答格式与当前请求不符。');
  if (request.kind === 'confirmation' && typeof answer.confirmed !== 'boolean') {
    throw new UserError('请选择确认或拒绝。');
  }
  if (request.kind === 'choice' && ((answer.optionId !== undefined
    && !request.options.some(option => option.id === answer.optionId))
    || (!answer.optionId && !answer.text?.trim()))) {
    throw new UserError('请选择有效选项或填写回答。');
  }
  if (request.kind === 'input' && !answer.text?.trim()) throw new UserError('请输入回答内容。');
}
