import { UserError, userAnswerSchema } from '../storage/domain.ts';
import type { PlanEvent, UserAnswer, UserRequest } from '../storage/domain.ts';
import type { AgentRecords } from '../storage/agent-store.ts';
import type { PeerResult } from './agent-contract.ts';

// `approval` is modelled for the Phase 2 ADR-0002 gate; no IPC or producer exposes it yet.
export type InterventionKind = 'plan' | 'user_input' | 'approval';
export type InterventionContext = { taskId: string; sessionId: string; runId: string };

type Waiter = InterventionContext & {
  kind: InterventionKind;
  plan: PlanEvent | null;
  request: UserRequest | null;
  resolve: (result: PeerResult) => void;
  reject: (error: Error) => void;
};

export type InterventionDeps = {
  agents: AgentRecords;
  active: (sessionId: string) => { pause(): void; resume(): void } | undefined;
  taskTarget: (taskId: string, sessionId: string) => void;
  assertWritable: (taskId: string) => void;
  hasExecuting: () => boolean;
  markAction: (sessionId: string, action: string) => void;
  resume: (input: { sessionId: string; text: string }) => void;
  onChange: (urgent: boolean) => void;
};

/**
 * Single owner of Plan / Input / Approval lifecycles: one blocking-wait state machine,
 * one place that answers, rejects, cancels and recovers human interventions.
 */
export class InterventionCoordinator {
  #deps: InterventionDeps;
  #waiting = new Map<string, Waiter>();

  constructor(deps: InterventionDeps) {
    this.#deps = deps;
  }

  isSessionWaiting(sessionId: string): boolean {
    for (const waiter of this.#waiting.values()) if (waiter.sessionId === sessionId) return true;
    return false;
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
    return this.#wait(`${ctx.sessionId}:${plan.planId}:${plan.revision}`, { ...ctx, kind: 'plan', plan, request: null });
  }

  awaitUserInput(ctx: InterventionContext, request: UserRequest): Promise<PeerResult> {
    return this.#wait(`${ctx.sessionId}:${request.requestId}`, { ...ctx, kind: 'user_input', plan: null, request });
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
    if (!live) {
      this.#resume(input.sessionId,
        `应用恢复后处理此前未确认方案。用户已${input.accepted ? '确认' : '拒绝'} PlanId=${plan.planId} revision=${plan.revision}。\n方案摘要：${plan.summary}\n方案详情：${plan.details}\n请在同一任务中基于保存的会话和当前页面状态继续；若方案被拒绝，不得按旧方案执行。如仍需人工，请生成新的结构化请求。`);
    }
    this.#deps.agents.event(input.sessionId, live?.runId ?? persisted!.runId, {
      kind: input.accepted ? 'change' : 'status',
      text: input.accepted ? `方案 ${plan.revision} 已确认` : `方案 ${plan.revision} 未接受`,
      exitCode: null,
      plan,
    });
    live?.resolve({ kind: 'plan', planId: plan.planId, revision: plan.revision, accepted: input.accepted });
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
    if (!live) {
      const response = request.kind === 'questions'
        ? request.questions.flatMap(question => {
          const reply = answer.answers?.find(reply => reply.questionId === question.id);
          if (!reply) return [];
          const option = question.options.find(option => option.id === reply.optionId);
          return [`问题：${question.prompt}\n问题ID：${question.id}\n选项：${option ? `${option.label} (${option.id})` : '未选择'}\n回答：${reply.text ?? ''}`];
        }).join('\n\n')
        : JSON.stringify(answer);
      this.#resume(input.sessionId,
        `应用恢复后继续此前中断的人工请求。原请求：${request.prompt}\n用户已明确回答：${response}\n请在同一任务中基于保存的会话和当前页面状态继续，不要假定中断前未确认的浏览器动作已成功。如仍需人工，请生成新的结构化请求。`);
    }
    this.#deps.agents.event(input.sessionId, live?.runId ?? persisted!.runId, {
      kind: 'status',
      text: '用户已处理人工请求',
      exitCode: null,
      interaction: { requestId: request.requestId, phase: 'answered', request, answer, reason: null },
    });
    live?.resolve({ kind: 'user_input', requestId: request.requestId, answer });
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
      }
    }
  }

  // A crash cannot resume a pending that never belonged to a Run; clearing it beats showing a dead card.
  cancelRecoveredPending(sessionId: string, reason = '应用重启后无法继续该待办，已清理。') {
    for (const event of this.#deps.agents.pending([sessionId])) {
      if (event.runId !== null) continue;
      if (event.plan) {
        this.#deps.agents.event(sessionId, null, {
          kind: 'status', text: '方案等待已取消', exitCode: null, plan: { ...event.plan, phase: 'rejected' },
        });
      } else if (event.interaction) {
        this.#deps.agents.event(sessionId, null, {
          kind: 'status', text: '人工请求已取消', exitCode: null,
          interaction: { ...event.interaction, phase: 'cancelled', answer: null, reason },
        });
      }
    }
  }

  // A persisted card is answerable only while it still owns a Run and no other Run is executing.
  #resumePoint(
    sessionId: string,
    match: (event: ReturnType<AgentRecords['pending']>[number]) => boolean,
    missing: string,
    present: (event: ReturnType<AgentRecords['pending']>[number]) => boolean,
  ) {
    const found = this.#deps.agents.pending([sessionId]).find(event => event.agentId === sessionId && match(event));
    if (!found || found.runId === null || !present(found)) throw new UserError(missing, 409);
    if (this.#deps.hasExecuting()) throw new UserError('已有另一项任务正在执行，请等待或先停止。', 409);
    return found;
  }

  #resume(sessionId: string, text: string) {
    this.#deps.resume({ sessionId, text });
  }

  #terminate(waiter: Waiter, reason: string) {
    if (waiter.plan) {
      this.#deps.agents.event(waiter.sessionId, waiter.runId, {
        kind: 'status', text: '方案等待已取消', exitCode: null, plan: { ...waiter.plan, phase: 'rejected' },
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

  #wait(key: string, waiter: Omit<Waiter, 'resolve' | 'reject'>): Promise<PeerResult> {
    if (this.#waiting.has(key)) throw new UserError('相同人工请求已经存在。', 409);
    const active = this.#deps.active(waiter.sessionId);
    if (!active) throw new UserError('当前任务已结束，不能创建人工请求。', 409);
    this.#deps.markAction(waiter.sessionId, waiter.plan ? '等待你确认方案' : '等待你处理请求');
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
    active.pause();
    return new Promise<PeerResult>((resolve, reject) => {
      this.#waiting.set(key, { ...waiter, resolve, reject });
      this.#deps.onChange(true);
    }).finally(() => {
      this.#waiting.delete(key);
      this.#deps.active(waiter.sessionId)?.resume();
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
