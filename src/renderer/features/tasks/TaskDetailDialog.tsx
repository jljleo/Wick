import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, UserRound } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { UserAnswer, UserRequest } from '../../../domain.ts';
import type { PendingAction, TaskDetail, TaskMessage, TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { EmptyNote } from '../../components/ui.tsx';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useConfirmAction } from '../../hooks/use-confirm-action.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { formatTime, participantStatusLabels, taskStatusLabels } from '../../lib/format.ts';
import { useShell, type SendTransaction, type TaskPane } from '../../stores/shell.ts';
import { taskMessageGate, taskMessageSubmission } from './task-message-gate.ts';
import { modelFailureMessage } from '../../../model-failure.ts';

const panes = ['overview', 'conversation', 'evidence'] as const;
type AnswerGroup = {
  id: string;
  prompt: string;
  description?: string;
  required: boolean;
  placeholder?: string;
  options: UserRequest['options'];
};

function pendingKey(taskId: string, item: PendingAction) {
  return `${taskId}/${item.sessionId}/${item.request?.requestId ?? `${item.plan?.planId}:${item.plan?.revision}`}`;
}

function active(task: TaskSummary | undefined) {
  return !!task?.participants.some(participant => ['starting', 'running', 'stopping'].includes(participant.status));
}

function isTaskNotFound(cause: unknown) {
  if (!(cause instanceof Error)) return false;
  return ('code' in cause && cause.code === 'GOALLEAD_404') || cause.name === 'GOALLEAD_404';
}

function latestReply(detail: TaskDetail | undefined) {
  return detail?.messages.findLast(message => message.role === 'assistant');
}

function latestResult(detail: TaskDetail | undefined) {
  return detail?.runs.find(run => run.status === 'succeeded' && run.result);
}

const failureLabels = {
  authentication: '认证失败',
  quota: '额度或频率受限',
  network: '连接失败',
  aborted: '请求中止',
  unknown: '原因未确认',
} as const;

export function ModelFailureRecovery({ task, draftKey, composerId, browserOutcomeUnknown = false, browserOutcomeReviewed = false, onInspect, onReviewOutcome, onLoadRequest }: {
  task: TaskSummary;
  draftKey: string;
  composerId: string;
  browserOutcomeUnknown?: boolean;
  browserOutcomeReviewed?: boolean;
  onInspect?: (opener: HTMLElement | null) => void;
  onReviewOutcome?: () => void;
  onLoadRequest?: () => void;
}) {
  const setDraft = useShell(state => state.setDraft);
  const openSettings = useShell(state => state.openSettings);
  const queryClient = useQueryClient();
  const [recovering, setRecovering] = useState(false);
  const [reviewingOutcome, setReviewingOutcome] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const failure = task.failure;
  if (!failure && !browserOutcomeUnknown) return null;
  const failedText = task.latestRun?.status === 'failed' ? task.latestRun.text : null;
  const needsReview = browserOutcomeUnknown && !browserOutcomeReviewed;
  const hasTaskProcess = task.participants.some(participant =>
    ['starting', 'idle', 'running', 'stopping'].includes(participant.status));
  const heading = task.error ?? (failure
    ? modelFailureMessage(failure)
    : '请求未正常结束，需要先核对浏览器动作结果。');

  function loadRequest() {
    if (!failedText) return;
    setDraft(draftKey, failedText);
    onLoadRequest?.();
    requestAnimationFrame(() => document.getElementById(composerId)?.focus());
  }

  async function reauthenticate() {
    if (recovering) return;
    setRecoveryError('');
    setRecovering(true);
    try {
      if (hasTaskProcess) {
        await api.exitTask({ taskId: task.id });
      }
      const state = await api.getAgentState();
      queryClient.setQueryData(['agent-state'], state);
      if (state.locked || state.configurationLocked) {
        setRecoveryError('仍有任务或设置操作占用模型运行。请先等待该任务结束或退出其进程，再重新认证。');
        return;
      }
      openSettings('providers');
    } catch (cause) {
      setRecoveryError(cause instanceof Error ? cause.message : '退出任务进程失败，暂时无法重新认证。');
    } finally {
      setRecovering(false);
    }
  }

  async function reviewOutcome() {
    if (reviewingOutcome || !onReviewOutcome) return;
    setRecoveryError('');
    setReviewingOutcome(true);
    try {
      await onReviewOutcome();
    } catch (cause) {
      setRecoveryError(cause instanceof Error ? cause.message : '核对结果保存失败，请重试。');
    } finally {
      setReviewingOutcome(false);
    }
  }

  return (
    <section className={`task-failure ${failure?.code ?? (browserOutcomeUnknown ? 'waiting' : 'unknown')}`}
      aria-label={needsReview ? '浏览器动作结果待核对' : browserOutcomeUnknown ? '浏览器结果已核对' : failure ? '模型请求失败' : '请求未正常结束'}>
      <div className="task-failure__heading">
        <span className={`status-tag ${needsReview ? 'waiting' : failure?.code ?? 'unknown'}`}>{needsReview ? '动作结果待核对' : browserOutcomeUnknown ? '浏览器结果已核对' : failure ? failureLabels[failure.code] : '请求未正常结束'}</span>
        <strong>{heading}</strong>
      </div>
      {browserOutcomeUnknown ? <p className="task-failure__warning">
        模型响应在浏览器动作后失败，页面可能已经完成提交、删除或其他操作。先核对工作记录与截图，再决定是否继续。
        {!needsReview ? ' 已记录本次核对；仍请确认不会重复执行不可逆动作。' : null}
      </p> : null}
      <div className="task-failure__actions">
        {browserOutcomeUnknown
          ? <button type="button" className="button" onClick={event => onInspect?.(event.currentTarget)}>查看工作记录</button>
          : null}
        {needsReview
          ? <button type="button" className="button primary" disabled={reviewingOutcome} aria-busy={reviewingOutcome}
            onClick={() => void reviewOutcome()}>{reviewingOutcome ? '正在保存…' : '我已核对页面与截图'}</button>
          : null}
        {failure?.code === 'authentication'
          ? <button type="button" className="button primary" disabled={recovering} aria-busy={recovering} onClick={() => void reauthenticate()}>{recovering ? '正在退出…' : '重新认证'}</button>
          : null}
        {failure?.code === 'quota' || failure?.code === 'unknown'
          ? <button type="button" className="button" onClick={() => openSettings('providers')}>检查模型设置</button>
          : null}
        {failedText && !needsReview
          ? <button type="button" className="button" onClick={loadRequest}>载入上次要求</button>
          : null}
      </div>
      {failure?.code === 'authentication' && hasTaskProcess
        ? <p className="muted small">重新认证前会退出此任务的空闲 Agent 进程。</p>
        : null}
      <p className="inline-error" role="alert" hidden={!recoveryError}>{recoveryError}</p>
      {failure?.detail
        ? <details className="task-failure__detail">
          <summary>技术详情</summary>
          <code>{failure.detail}</code>
        </details>
        : null}
    </section>
  );
}

function answerValue(request: UserRequest, answers: Array<{ questionId: string; optionId?: string; text?: string }>): UserAnswer {
  if (request.kind === 'confirmation') return { confirmed: false };
  if (request.kind === 'questions') {
    return { answers: answers.filter(answer => answer.optionId || answer.text?.trim()).map(answer => answer.optionId ? { questionId: answer.questionId, optionId: answer.optionId } : { questionId: answer.questionId, text: answer.text!.trim() }) };
  }
  const first = answers[0];
  return first?.optionId ? { optionId: first.optionId } : { text: first?.text?.trim() ?? '' };
}

function hasAnswer(request: UserRequest | null | undefined, answers: Array<{ questionId: string; optionId?: string; text?: string }>) {
  return !!request && request.kind !== 'confirmation' && answers.some(answer => answer.optionId || answer.text?.trim());
}

function AnswerField({ request, formKey }: { request: UserRequest; formKey: string }) {
  const answers = useShell(state => state.answers[formKey]) ?? [];
  const setAnswers = useShell(state => state.setAnswers);
  const groups: AnswerGroup[] = request.kind === 'questions' ? request.questions.map(question => ({
    id: question.id,
    prompt: question.prompt,
    description: question.description,
    required: question.required,
    placeholder: question.placeholder,
    options: question.options,
  })) : request.kind === 'choice' ? [{ id: '', prompt: '', required: false, options: request.options, placeholder: request.prompt }] : request.kind === 'input' ? [{ id: '', prompt: '', required: false, options: [], placeholder: undefined }] : [];

  return (
    <div className="answer-fields">
      {groups.map((group, index) => {
        const current = answers.find(answer => answer.questionId === group.id);
        return (
          <fieldset key={`${group.id}-${index}`}>
            {group.prompt ? <legend>{group.prompt}{group.required ? ' 待明确' : ''}</legend> : null}
            {group.description ? <p className="muted small">{group.description}</p> : null}
            <div className="answer-group" data-question-id={group.id} data-index={index}>
              {group.options.map((option, optionIndex) => (
                <label className="request-option-row" key={option.id}>
                <input type="radio" name={`${formKey}-${group.id}`} value={option.id} checked={current?.optionId === option.id} onChange={() => setAnswers(formKey, answers.some(answer => answer.questionId === group.id) ? answers.map(answer => answer.questionId === group.id ? { questionId: group.id, optionId: option.id } : answer) : [...answers, { questionId: group.id, optionId: option.id }])} />
                  <span className="request-option-number" aria-hidden="true">{optionIndex + 1}</span>
                  <span>{option.label}{option.recommended ? ' 推荐' : ''}{option.description ? <small>{option.description}</small> : null}</span>
                </label>
              ))}
              <Textarea
                rows={1}
                maxLength={4000}
                aria-label={group.options.length ? '自行填写答案' : '你的回答'}
                placeholder={group.options.length ? '或自行填写答案' : group.placeholder ?? '填写你的回答，也可以说明尚未确定'}
                value={current?.text ?? ''}
                onChange={event => {
                  const next = answers.filter(answer => answer.questionId !== group.id);
                  if (event.target.value) next.push({ questionId: group.id, text: event.target.value });
                  setAnswers(formKey, next);
                }}
              />
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export function PendingForms({ task, taskId, blocked = false, onDone, onLater }: { task: TaskSummary; taskId: string; blocked?: boolean; onDone: () => Promise<void>; onLater: () => void }) {
  const confirmExecution = useConfirmExecution();
  const setAnswers = useShell(state => state.setAnswers);
  const allAnswers = useShell(state => state.answers);
  const [sending, setSending] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function respond(item: PendingAction, accepted?: boolean) {
    const key = pendingKey(taskId, item);
    if (sending || blocked) return;
    if (item.request && item.request.kind !== 'confirmation' && !hasAnswer(item.request, useShell.getState().answers[key] ?? [])) return;
    setSending(key);
    setErrors(current => ({ ...current, [key]: '' }));
    try {
      if (!await confirmExecution()) return;
      if (item.plan) {
        await api.respondToTaskPlan({ taskId, sessionId: item.sessionId, planId: item.plan.planId, revision: item.plan.revision, accepted: !!accepted });
      } else if (item.request) {
        const answers = useShell.getState().answers[key] ?? [];
        const answer = item.request.kind === 'confirmation' ? { confirmed: !!accepted } : answerValue(item.request, answers);
        await api.respondToTaskRequest({ taskId, sessionId: item.sessionId, requestId: item.request.requestId, answer });
        setAnswers(key, []);
      }
      await onDone();
    } catch (cause) {
      setErrors(current => ({ ...current, [key]: cause instanceof Error ? cause.message : '提交失败。' }));
    } finally {
      setSending(null);
    }
  }

  if (!task.pending.length) return <EmptyNote>暂无人工待办。</EmptyNote>;
  return (
    <>
      {task.pending.map(item => {
        const key = pendingKey(taskId, item);
        const request = item.request;
        const answers = allAnswers[key] ?? [];
        const isSending = sending === key;
        const canSubmit = !blocked && !isSending && hasAnswer(request, answers);
        return (
          <form className="pending-form" tabIndex={-1} key={key} onSubmit={event => {
            event.preventDefault();
            if (!item.plan && request?.kind !== 'confirmation') void respond(item);
          }}>
            <div className="pending-heading"><div className="pending-source">{item.agentName}</div><span className="pending-kind">{item.plan ? '方案确认' : request?.kind === 'confirmation' ? '确认' : request?.kind === 'choice' || request?.kind === 'questions' ? '选择' : '补充信息'}</span></div>
            {request ? <>
              <p className="request-prompt text-block">{request.prompt}</p>
              {request.kind !== 'confirmation' ? <AnswerField request={request} formKey={key} /> : null}
              {request.kind === 'questions' ? <p className="muted small">可以先回答一部分，或说明尚未确定。</p> : null}
            </> : item.plan ? <>
              <h4>{item.plan.summary}</h4>
              <div className="text-block">{item.plan.details}</div>
              <p className="muted small">调整原因：{item.plan.reason} · 版本 {item.plan.revision}</p>
            </> : null}
            {blocked ? <p className="muted small">浏览器动作结果待核对；先查看工作记录与截图，确认后才能提交。</p> : null}
            <p className="pending-error inline-error" role="alert" hidden={!errors[key]}>{errors[key]}</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={onLater}>稍后处理</button>
              {item.plan ? <><button type="button" className="button" disabled={blocked || isSending} onClick={() => void respond(item, false)}>拒绝方案</button><button type="button" className="button primary" disabled={blocked || isSending} onClick={() => void respond(item, true)}>确认方案</button></> : request?.kind === 'confirmation' ? <><button type="button" className="button" disabled={blocked || isSending} onClick={() => void respond(item, false)}>拒绝</button><button type="button" className="button primary" disabled={blocked || isSending} onClick={() => void respond(item, true)}>确认</button></> : <button className="button primary" type="submit" data-answer-submit disabled={!canSubmit}>提交回答</button>}
            </div>
          </form>
        );
      })}
    </>
  );
}

export function MessageList({ messages, id = 'task-messages', active = true }: { messages: TaskMessage[]; id?: string; active?: boolean }) {
  const reply = messages.findLast(message => message.role === 'assistant');
  const list = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const follow = useRef(true);

  useLayoutEffect(() => {
    if (!active) {
      scroller.current = null;
      return;
    }
    const element = list.current;
    if (!element) return;
    let container: HTMLElement = element;
    for (let current: HTMLElement | null = element; current; current = current.parentElement) {
      const { overflowY } = getComputedStyle(current);
      if (/(auto|scroll)/.test(overflowY)) {
        container = current;
        break;
      }
    }
    scroller.current = container;
    follow.current = true;
    const update = () => {
      follow.current = container.scrollHeight - container.scrollTop - container.clientHeight <= 24;
    };
    container.addEventListener('scroll', update, { passive: true });
    container.scrollTop = container.scrollHeight;
    const frame = requestAnimationFrame(() => {
      if (follow.current) container.scrollTop = container.scrollHeight;
    });
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener('scroll', update);
      if (scroller.current === container) scroller.current = null;
    };
  }, [active, id]);

  useLayoutEffect(() => {
    if (!active) return;
    const container = scroller.current;
    if (!container || !follow.current) return;
    container.scrollTop = container.scrollHeight;
    const frame = requestAnimationFrame(() => {
      if (follow.current) container.scrollTop = container.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, active, id]);

  return (
    <div ref={list} id={id} className="task-messages" role="log" aria-label="当前任务对话" aria-live="polite">
      {messages.length ? messages.map(message => (
        <article className={`task-message ${message.role}`} key={message.id} {...(message === reply ? { 'data-latest-reply': true, tabIndex: -1 } : {})}>
          <span className="message-avatar" aria-hidden="true">{message.role === 'user' ? <UserRound size={14}/> : <Bot size={14}/>}</span>
          <div className="message-content">
            <div className="message-source"><strong>{message.role === 'user' ? message.senderName ?? '你' : message.agentName}</strong><time>{formatTime(message.at)}</time></div>
            <div className="text-block">{message.text}</div>
          </div>
        </article>
      )) : <EmptyNote>暂无任务消息</EmptyNote>}
    </div>
  );
}

export function TaskDetailDialog({ workspace, workspaceError }: { workspace?: WorkspaceSnapshot; workspaceError?: Error | null }) {
  const taskId = useShell(state => state.taskId);
  const closeTask = useShell(state => state.closeTask);
  const taskOrigin = useShell(state => state.taskOrigin);
  const taskPane = useShell(state => state.taskPane);
  const notify = useShell(state => state.notify);
  const drafts = useShell(state => state.drafts);
  const sendTransactions = useShell(state => state.sendTransactions);
  const sendOperations = useShell(state => state.sendOperations);
  const setDraft = useShell(state => state.setDraft);
  const clearDraftIfUnchanged = useShell(state => state.clearDraftIfUnchanged);
  const beginSend = useShell(state => state.beginSend);
  const beginSendOperation = useShell(state => state.beginSendOperation);
  const endSendOperation = useShell(state => state.endSendOperation);
  const updateSend = useShell(state => state.updateSend);
  const clearSend = useShell(state => state.clearSend);
  const clearDrafts = useShell(state => state.clearDrafts);
  const confirmExecution = useConfirmExecution();
  const confirmAction = useConfirmAction();
  const { shouldSend } = useUiSettings();
  const queryClient = useQueryClient();
  const [pane, setPane] = useState<TaskPane>('overview');
  const [target, setTarget] = useState('');
  const [interventionOpen, setInterventionOpen] = useState(false);
  const [interventionText, setInterventionText] = useState('');
  const [interventionError, setInterventionError] = useState('');
  const [taskError, setTaskError] = useState('');
  const [sending, setSending] = useState(false);
  const [checkingSend, setCheckingSend] = useState(false);
  const [checkingIntervention, setCheckingIntervention] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [managing, setManaging] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState('');
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [lastRead, setLastRead] = useState<{ taskId: string; at: Date } | null>(null);
  const [freshDetailFor, setFreshDetailFor] = useState<string | null>(null);
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [titleTruncated, setTitleTruncated] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const loadedId = useRef<string | null>(null);
  const dialogGeneration = useRef(0);
  const mounted = useRef(true);
  const detailQuery = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.getTask({ taskId: taskId! }),
    enabled: !!taskId,
    refetchInterval: taskId ? 1500 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const detail = detailQuery.data;
  const summary = detail?.task ?? workspace?.tasks.find(task => task.id === taskId);
  const detailReady = detail?.task.id === freshDetailFor;
  const lastReadForTask = lastRead?.taskId === taskId ? lastRead.at : null;
  const latest = latestReply(detail);
  const result = latestResult(detail);
  const browserUncertain = !!summary?.browserOutcomeUncertain;
  const outcomeRunId = summary?.browserOutcomeUncertain ? summary.latestRun?.id ?? null : null;
  const browserUncertainBlocked = browserUncertain && summary?.browserOutcomeReviewedRunId !== outcomeRunId;
  const busy = workspace?.busy ?? false;
  const activeTask = active(summary);

  useEffect(() => {
    if (taskId && detailQuery.data?.task.id === taskId && detailQuery.dataUpdatedAt) {
      setLastRead({ taskId, at: new Date(detailQuery.dataUpdatedAt) });
    }
  }, [taskId, detailQuery.data?.task.id, detailQuery.dataUpdatedAt]);

  useEffect(() => {
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (taskId) setPane(taskPane);
  }, [taskId, taskPane]);

  useEffect(() => {
    if (!taskId) {
      loadedId.current = null;
      dialogGeneration.current++;
      setFreshDetailFor(null);
      return;
    }
    originRef.current = taskOrigin;
    if (loadedId.current !== taskId) {
      const switchingOpenTask = loadedId.current !== null;
      loadedId.current = taskId;
      const generation = ++dialogGeneration.current;
      setFreshDetailFor(null);
      setPane(taskPane);
      setTarget('');
      setTaskError('');
      setSending(false);
      setCheckingSend(false);
      setCheckingIntervention(false);
      setPausing(false);
      setManaging(false);
      setRenaming(false);
      setScreenshots({});
      setInterventionOpen(false);
      setInterventionText('');
      setTitleExpanded(false);
      // Radix owns initial dialog focus; only move it when one open task replaces another.
      if (switchingOpenTask) requestAnimationFrame(() => titleRef.current?.focus());
      void refreshDetail(taskId, generation).catch(() => {});
    }
  }, [taskId, taskOrigin]);

  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) {
      setTitleTruncated(false);
      return;
    }
    const measure = () => {
      const truncated = title.scrollHeight > title.clientHeight + 1;
      setTitleTruncated(current => current === truncated ? current : truncated);
      if (!truncated) setTitleExpanded(false);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(title);
    return () => observer.disconnect();
  }, [taskId, summary?.title, detailReady]);

  useEffect(() => {
    if (!taskId) return;
    const generation = dialogGeneration.current;
    return queryClient.getQueryCache().subscribe(event => {
      if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual
        && event.query.queryKey[0] === 'task' && event.query.queryKey[1] === taskId) {
        acceptFreshDetail(queryClient.getQueryData<TaskDetail>(['task', taskId]), taskId, generation);
      }
    });
  }, [taskId, queryClient]);

  function close() {
    const origin = originRef.current;
    closeTask();
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const fallback = document.querySelector<HTMLElement>('.visual-workspace__details');
      (origin?.isConnected ? origin : fallback)?.focus({ preventScroll: true });
    }, 0);
  }

  function isCurrent(targetId: string, generation: number) {
    return generation === dialogGeneration.current && useShell.getState().taskId === targetId;
  }

  function acceptFreshDetail(result: TaskDetail | undefined, targetId: string, generation: number) {
    if (isCurrent(targetId, generation) && result?.task.id === targetId) setFreshDetailFor(targetId);
  }

  async function refreshDetail(targetId = taskId, generation = dialogGeneration.current) {
    const result = await detailQuery.refetch({ cancelRefetch: true });
    if (targetId && !result.isError) acceptFreshDetail(result.data, targetId, generation);
  }

  async function refreshAll() {
    await Promise.all([refreshDetail(), queryClient.invalidateQueries({ queryKey: ['workspace'] })]);
  }

  async function reviewBrowserOutcome() {
    if (!taskId) return;
    const reviewed = await api.reviewBrowserOutcome({ taskId });
    queryClient.setQueryData<TaskDetail>(['task', taskId], current =>
      current ? { ...current, task: reviewed } : current);
    queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current
      ? { ...current, tasks: current.tasks.map(item => item.id === reviewed.id ? reviewed : item) }
      : current);
  }

  function showWorkRecord(focusTab = false) {
    setPane('evidence');
    requestAnimationFrame(() => {
      if (focusTab) document.querySelector<HTMLElement>('#task-detail-tabs [data-task-pane="evidence"]')?.focus();
      requestAnimationFrame(() => document.getElementById('task-events-label')?.scrollIntoView?.({ block: 'center' }));
    });
  }

  const task = summary;
  const participants = task?.participants ?? [];
  const targetValue = participants.some(participant => participant.sessionId === target) ? target : task?.primarySessionId ?? '';
  const draftKey = `${taskId ?? ''}/${targetValue}`;
  const draft = drafts[draftKey] ?? '';
  const transaction = sendTransactions[draftKey];
  const sendOperation = transaction ? sendOperations[transaction.requestId] : undefined;
  const interventionDraftKey = taskId ? `${taskId}/intervene` : '';
  const interventionTransaction = interventionDraftKey ? sendTransactions[interventionDraftKey] : undefined;
  const interventionBlocked = browserUncertainBlocked;
  const interventionDisplayError = interventionError || interventionTransaction?.error || '';
  const taskDialogLocked = managing || sending;
  const interventionTextLocked = sending
    || !!interventionTransaction && interventionTransaction.phase !== 'not-applied';
  const messageGate = taskMessageGate(task, targetValue, busy);
  const canSend = messageGate.allowed && detailReady && !detailQuery.isError && !managing && !sending && !transaction
    && !browserUncertainBlocked && !!draft.trim();
  const hasTaskProcess = participants.some(participant =>
    ['starting', 'idle', 'running', 'stopping'].includes(participant.status));
  const sendHint = managing ? '任务操作进行中，请稍候' :
    sendOperation === 'checking' ? '正在核对发送结果…' :
      sending || sendOperation === 'sending' ? '正在发送，等待任务记录确认' :
      transaction?.error ? transaction.error :
        transaction ? '发送结果未确认，请先核对任务记录' :
          detailQuery.isError ? '任务记录读取失败，暂不可发送' :
            browserUncertainBlocked ? '浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续' :
              !detailReady ? '任务记录读取中，暂不可发送' : messageGate.reason;
  const events = (detail?.events ?? []).filter(event => event.kind !== 'message' && !event.usage);
  const visibleEvents = pane === 'overview' ? events.slice(-4) : events;
  const shots = (detail?.events ?? []).flatMap(event => [
    ...(event.browser?.screenshots ?? []).map(path => ({ event, path })),
    ...(event.browserAction?.screenshot ? [{ event, path: event.browserAction.screenshot }] : []),
  ]);

  async function pauseAndIntervene() {
    if (interventionTransaction) {
      setInterventionText(drafts[interventionDraftKey] ?? interventionTransaction.originalDraft);
      setInterventionError(interventionTransaction.error);
      setInterventionOpen(true);
      return;
    }
    if (!task || task.archivedAt || managing || (!task.paused && !activeTask) || pausing) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    setPausing(true);
    setTaskError('');
    try {
      if (!task.paused) await api.pauseTask({ taskId: targetId });
      if (generation !== dialogGeneration.current || useShell.getState().taskId !== targetId) return;
      await refreshAll();
      if (generation !== dialogGeneration.current || useShell.getState().taskId !== targetId) return;
      setInterventionText(drafts[`${targetId}/intervene`] ?? '');
      setInterventionError(useShell.getState().sendTransactions[`${targetId}/intervene`]?.error ?? '');
      setInterventionOpen(true);
    } catch (cause) {
      if (isCurrent(targetId, generation)) {
        setTaskError(cause instanceof Error ? cause.message : '暂停任务失败。');
      }
    } finally {
      if (isCurrent(targetId, generation)) setPausing(false);
    }
  }

  async function intervene() {
    if (!task || task.archivedAt || managing || !interventionText.trim() || sending || interventionTransaction) return;
    if (interventionBlocked) {
      setInterventionError('浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续。');
      return;
    }
    const targetId = task.id;
    const generation = dialogGeneration.current;
    const transaction: SendTransaction = {
      kind: 'intervention',
      requestId: crypto.randomUUID(),
      taskId: targetId,
      sessionId: task.primarySessionId,
      draftKey: `${targetId}/intervene`,
      text: interventionText.trim(),
      originalDraft: interventionText,
      messageBaseline: detail?.messageCursor ?? 0,
      phase: 'sending',
      error: '',
    };
    setInterventionError('');
    try {
      if (!await confirmExecution()) return;
      if (!isCurrent(targetId, generation)) return;
      if (!beginSend(transaction)) {
        setInterventionError('无法保存发送事务，本次调整未提交。');
        return;
      }
      await submitIntervention(transaction, generation, targetId);
    } catch (cause) {
      if (isCurrent(targetId, generation)) {
        setInterventionError(cause instanceof Error ? cause.message : '提交调整失败。');
      }
    }
  }

  async function reconcileSubmission(check: SendTransaction) {
    return taskMessageSubmission(check);
  }

  async function reconcileIntervention(
    transaction: SendTransaction,
    generation: number,
    cause?: unknown,
  ) {
    const draftRevision = useShell.getState().draftRevisions[transaction.draftKey] ?? 0;
    const outcome = await reconcileSubmission(transaction);
    if (outcome === 'applied') {
      if (!clearSend(transaction.draftKey, transaction.requestId)) {
        const message = '调整已确认提交，但本地发送事务无法清除。请保持任务打开并再次核对。';
        if (isCurrent(transaction.taskId, generation)) setInterventionError(message);
        return 'ambiguous' as const;
      }
      clearDraftIfUnchanged(
        transaction.draftKey,
        transaction.originalDraft,
        draftRevision,
      );
      if (isCurrent(transaction.taskId, generation)) {
        setInterventionOpen(false);
        void refreshAll().catch(() => {});
      }
      return outcome;
    }
    const failure = cause instanceof Error ? `：${cause.message}` : '';
    const message = outcome === 'not-applied'
      ? `调整未生效，可使用原标识重试${failure}`
      : outcome === 'ambiguous'
        ? `任务记录中有相同的介入内容，但请求标识不同，不能确认本次调整结果${failure}`
        : `调整结果未确认，请核对任务记录后再决定是否重试${failure}`;
    const persisted = updateSend(transaction.draftKey, transaction.requestId, {
      phase: outcome === 'not-applied' ? 'not-applied' : 'uncertain',
      error: message,
    });
    if (isCurrent(transaction.taskId, generation)) {
      setInterventionError(persisted ? message : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    }
    return outcome;
  }

  async function submitIntervention(transaction: SendTransaction, generation: number, targetId: string) {
    setSending(true);
    setInterventionError('');
    try {
      await api.interveneTask({
        taskId: transaction.taskId,
        text: transaction.text,
        requestId: transaction.requestId,
      });
      await reconcileIntervention(transaction, generation);
    } catch (cause) {
      await reconcileIntervention(transaction, generation, cause);
    } finally {
      if (isCurrent(targetId, generation)) setSending(false);
    }
  }

  async function checkIntervention() {
    if (!interventionTransaction || checkingIntervention || sending) return;
    const check = interventionTransaction;
    const generation = dialogGeneration.current;
    setCheckingIntervention(true);
    setInterventionError('');
    try {
      await reconcileIntervention(check, generation);
    } finally {
      if (isCurrent(check.taskId, generation)) setCheckingIntervention(false);
    }
  }

  async function retryIntervention() {
    if (!interventionTransaction || interventionTransaction.phase !== 'not-applied' || task?.archivedAt || managing || sending) return;
    if (interventionBlocked) {
      setInterventionError('浏览器动作结果待核对；先查看工作记录与截图，确认后才能重试。');
      return;
    }
    const transaction = interventionTransaction;
    const targetId = transaction.taskId;
    const generation = dialogGeneration.current;
    if (!updateSend(transaction.draftKey, transaction.requestId, { phase: 'sending', error: '' })) {
      setInterventionError('无法保存本次重试事务，尚未重新提交。请稍后再次核对。');
      return;
    }
    await submitIntervention({ ...transaction, phase: 'sending', error: '' }, generation, targetId);
  }

  async function checkUncertainSend() {
    if (!transaction || checkingSend || sending || !beginSendOperation(transaction.requestId, 'checking')) return;
    const check = transaction;
    const generation = dialogGeneration.current;
    const draftRevision = useShell.getState().draftRevisions[check.draftKey] ?? 0;
    setCheckingSend(true);
    try {
      const outcome = await reconcileSubmission(check);
      if (!isCurrent(check.taskId, generation)) return;
      if (outcome === 'unknown') {
        setTaskError('发送结果未确认。请继续核对任务记录后再决定是否重发。');
        return;
      }
      if (outcome === 'applied') {
        if (!clearSend(check.draftKey, check.requestId)) {
          setTaskError('消息已确认提交，但本地发送事务无法清除。请保持任务打开并再次核对。');
          return;
        }
        clearDraftIfUnchanged(
          check.draftKey,
          check.originalDraft,
          draftRevision,
        );
        setTaskError('发送响应丢失；最新任务记录已确认消息提交成功。');
      } else if (outcome === 'not-applied') {
        if (!clearSend(check.draftKey, check.requestId)) {
          setTaskError('任务记录未发现本次消息，但本地发送事务无法清除。请保持任务打开并稍后重试核对。');
          return;
        }
        setTaskError('最新任务记录未发现本次消息，发送未生效。');
      } else {
        const message = '发送结果未确认：任务记录中有相同文本，但请求标识不同。';
        const persisted = updateSend(check.draftKey, check.requestId, { phase: 'uncertain', error: message });
        setTaskError(persisted ? message : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
      }
    } finally {
      endSendOperation(check.requestId);
      if (isCurrent(check.taskId, generation)) setCheckingSend(false);
    }
  }

  async function sendMessage() {
    if (!task || !canSend || transaction) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    const submitted = draft;
    const originalDraft = draft;
    const check = {
      taskId: targetId,
      draftKey,
      text: submitted.trim(),
      messageBaseline: detail?.messageCursor ?? 0,
    };
    const draftRevision = useShell.getState().draftRevisions[draftKey] ?? 0;
    let next: SendTransaction | null = null;
    setTaskError('');
    try {
      if (!await confirmExecution()) return;
      if (!isCurrent(targetId, generation)) return;
      next = {
        ...check,
        kind: 'message',
        requestId: crypto.randomUUID(),
        sessionId: targetValue,
        originalDraft,
        phase: 'sending',
        error: '',
      };
      if (!beginSend(next)) {
        if (isCurrent(targetId, generation)) setTaskError('无法保存发送事务，本次消息未发送。');
        return;
      }
      beginSendOperation(next.requestId, 'sending');
      setSending(true);
      await api.sendTaskMessage({
        taskId: targetId,
        sessionId: targetValue || undefined,
        text: submitted.trim(),
        requestId: next.requestId,
      });
      await settleMessage(next, generation, undefined, draftRevision);
    } catch (cause) {
      if (!next) {
        if (isCurrent(targetId, generation)) {
          setTaskError(cause instanceof Error ? cause.message : '发送失败。');
        }
        return;
      }
      await settleMessage(next, generation, cause, draftRevision);
    } finally {
      if (next) endSendOperation(next.requestId);
      if (isCurrent(targetId, generation)) setSending(false);
    }
  }

  async function settleMessage(transaction: SendTransaction, generation: number, cause?: unknown, draftRevision?: number) {
    const outcome = await reconcileSubmission(transaction);
    const failure = cause instanceof Error ? `：${cause.message}` : '';
    if (outcome === 'applied') {
      if (!clearSend(transaction.draftKey, transaction.requestId)) {
        if (isCurrent(transaction.taskId, generation)) {
          setTaskError('消息已确认提交，但本地发送事务无法清除。请保持任务打开并再次核对。');
        }
        return;
      }
      if (draftRevision !== undefined) {
        clearDraftIfUnchanged(transaction.draftKey, transaction.originalDraft, draftRevision);
      }
      if (isCurrent(transaction.taskId, generation)) {
        setTaskError(cause ? '发送响应丢失；最新任务记录已确认消息提交成功。' : '');
      }
      void refreshAll().catch(() => {});
      return;
    }
    if (outcome === 'not-applied' && cause) {
      if (!clearSend(transaction.draftKey, transaction.requestId)) {
        if (isCurrent(transaction.taskId, generation)) {
          setTaskError('任务记录未发现本次消息，但本地发送事务无法清除。请保持任务打开并稍后重试核对。');
        }
        return;
      }
      if (isCurrent(transaction.taskId, generation)) setTaskError(`最新任务记录未发现本次消息，发送未生效${failure}`);
      return;
    }
    const message = outcome === 'not-applied'
      ? `宿主返回成功，但任务记录未发现本次消息，不能确认结果${failure}`
      : outcome === 'ambiguous'
        ? `发送结果未确认：任务记录中的证据与本次请求不一致${failure}`
        : `发送结果未确认，请保持任务打开并稍后核对${failure}`;
    const persisted = updateSend(transaction.draftKey, transaction.requestId, { phase: 'uncertain', error: message });
    if (isCurrent(transaction.taskId, generation)) {
      setTaskError(persisted ? message : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    }
  }

  async function cancelExecution() {
    if (!task || task.archivedAt || !activeTask || managing || pausing) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    setManaging(true);
    setTaskError('');
    try {
      await api.cancelTask({ taskId: targetId });
      if (!isCurrent(targetId, generation)) return;
      await refreshAll();
    } catch (cause) {
      if (isCurrent(targetId, generation)) {
        setTaskError(cause instanceof Error ? cause.message : '取消执行失败。');
      }
    } finally {
      if (isCurrent(targetId, generation)) setManaging(false);
    }
  }

  async function exitTask() {
    if (!task || managing) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    setManaging(true);
    setTaskError('');
    try {
      await api.exitTask({ taskId: targetId });
      if (!isCurrent(targetId, generation)) return;
      await refreshAll();
    } catch (cause) {
      if (isCurrent(targetId, generation)) {
        setTaskError(cause instanceof Error ? cause.message : '退出任务失败。');
      }
    } finally {
      if (isCurrent(targetId, generation)) setManaging(false);
    }
  }

  async function renameTask() {
    if (!task || managing) return;
    const nextTitle = renameTitle.trim();
    if (!nextTitle) {
      setTaskError('任务标题不能为空。');
      return;
    }
    if (nextTitle === task.title) {
      setRenaming(false);
      return;
    }
    const targetId = task.id;
    const generation = dialogGeneration.current;
    setManaging(true);
    setTaskError('');
    try {
      await api.renameTask({ taskId: targetId, title: nextTitle });
      if (!isCurrent(targetId, generation)) return;
      setRenaming(false);
      await refreshAll();
    } catch (cause) {
      if (isCurrent(targetId, generation)) {
        setTaskError(cause instanceof Error ? cause.message : '重命名任务失败。');
      }
    } finally {
      if (isCurrent(targetId, generation)) setManaging(false);
    }
  }

  async function toggleArchive() {
    if (!task || managing) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    if (!task.archivedAt && (activeTask || task.pending.length)) {
      if (!await confirmAction({
        title: '停止并归档此任务？',
        description: '当前执行和未处理的人工待办将停止；停止确认后任务才进入归档。你可以随后取消归档，但旧执行不会自动恢复。',
        confirmLabel: '停止并归档',
      })) return;
    }
    if (useShell.getState().taskId !== targetId || generation !== dialogGeneration.current) return;
    setManaging(true);
    setTaskError('');
    const archived = !task.archivedAt;
    try {
      await api.archiveTask({ taskId: targetId, archived });
      if (!isCurrent(targetId, generation)) return;
    } catch (cause) {
      try {
        const latest = await api.getTask({ taskId: targetId });
        if (!isCurrent(targetId, generation)) return;
        const applied = archived ? !!latest.task.archivedAt : !latest.task.archivedAt;
        queryClient.setQueryData(['task', targetId], latest);
        if (!applied) throw cause;
      } catch {
        if (!isCurrent(targetId, generation)) return;
        setTaskError(`${archived ? '归档' : '取消归档'}结果未确认，请重试读取任务后再决定：${cause instanceof Error ? cause.message : '未知错误'}`);
        return;
      }
    } finally {
      if (isCurrent(targetId, generation)) setManaging(false);
    }
    if (!isCurrent(targetId, generation)) return;
    await refreshAll();
  }

  async function deleteTask() {
    if (!task || managing) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    const hasWork = activeTask || task.pending.length > 0;
    if (!await confirmAction({
      title: hasWork ? '停止并删除此任务？' : '删除此任务？',
      description: '将删除此任务的本地记录；执行、会话和未处理待办会先停止。已发生的用量快照保留，此操作无法撤销。',
      confirmLabel: hasWork ? '停止并删除' : '删除任务',
    })) return;
    if (useShell.getState().taskId !== targetId || generation !== dialogGeneration.current) return;
    setManaging(true);
    setTaskError('');
    try {
      await api.deleteTask({ taskId: targetId });
      clearDeletedTaskDrafts(targetId);
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
      if (!isCurrent(targetId, generation)) return;
      setManaging(false);
      close();
    } catch (cause) {
      if (!isCurrent(targetId, generation)) return;
      try {
        await api.getTask({ taskId: targetId });
        if (!isCurrent(targetId, generation)) return;
        setTaskError(`删除结果未确认，任务记录仍可读取：${cause instanceof Error ? cause.message : '未知错误'}`);
      } catch (readCause) {
        if (!isCurrent(targetId, generation)) return;
        if (!isTaskNotFound(readCause)) {
          setTaskError(`删除结果未确认，暂时无法核对任务记录：${cause instanceof Error ? cause.message : '未知错误'}`);
          return;
        }
        clearDeletedTaskDrafts(targetId);
        await queryClient.invalidateQueries({ queryKey: ['workspace'] });
        if (!isCurrent(targetId, generation)) return;
        setManaging(false);
        close();
      }
    } finally {
      if (isCurrent(targetId, generation)) setManaging(false);
    }
  }

  function clearDeletedTaskDrafts(taskId: string) {
    if (!clearDrafts(`${taskId}/`)) {
      notify('任务已删除，但本地草稿记录清理失败；任务记录不会恢复。');
    }
  }

  return (
    <>
      <Dialog open={!!taskId} onOpenChange={next => { if (!next && !taskDialogLocked) close(); }}>
        <DialogContent
          id="task-dialog"
          aria-labelledby="task-title"
          aria-describedby="task-dialog-description"
          data-pane={pane}
          data-has-pending={String(!!task?.pending.length)}
          showCloseButton={false}
          onOpenAutoFocus={event => { event.preventDefault(); titleRef.current?.focus(); }}
          onCloseAutoFocus={event => event.preventDefault()}
        >
        <DialogDescription id="task-dialog-description" className="sr-only">任务详情、参与者、工作记录与审批</DialogDescription>
        <header className="task-dialog-header">
          <div className="task-title-copy">
            <span className="muted small">{detailReady ? 'Browser Agent 任务' : ''}</span>
            <DialogTitle asChild><h2 id="task-title" ref={titleRef} tabIndex={-1}>{task?.title ?? '正在读取任务…'}</h2></DialogTitle>
            {task && titleTruncated ? <div className="task-title-disclosure">
              <button type="button" className="text-button" aria-expanded={titleExpanded} aria-controls="task-title-full" onClick={() => setTitleExpanded(value => !value)}>{titleExpanded ? '收起完整标题' : '展开完整标题'}</button>
              <p id="task-title-full" hidden={!titleExpanded}>{task.title}</p>
            </div> : null}
          </div>
          <div className="header-actions">
            <span id="task-state" className={`status-tag ${task?.archivedAt ? 'archived' : task?.status ?? ''}`}>{task?.archivedAt ? '已归档' : task ? taskStatusLabels[task.status] : ''}</span>
            <button id="task-evidence-pending" className="button" type="button" hidden={!task?.pending.length || pane !== 'evidence'} onClick={() => { setPane('overview'); requestAnimationFrame(() => document.querySelector<HTMLFormElement>('#task-pending form')?.focus()); }}>查看待办</button>
            <button id="task-pause" className="button" type="button" hidden={!interventionTransaction && (!!task?.archivedAt || (!task?.paused && !activeTask))} disabled={pausing || managing || sending} onClick={() => void pauseAndIntervene()}>{interventionTransaction ? '核对调整结果' : task?.paused ? '调整并继续' : '暂停'}</button>
            <button id="task-cancel-execution" className="button" type="button" hidden={!!task?.archivedAt || !activeTask} disabled={managing || pausing} onClick={() => void cancelExecution()}>取消执行</button>
            <button className="icon-button" type="button" data-close="task-dialog" aria-label="关闭任务详情" disabled={taskDialogLocked} onClick={close}>×</button>
          </div>
        </header>
        <p id="task-error" className="inline-error" role="alert" hidden={!taskError}>{taskError}</p>
        <div id="task-read-error" className="task-read-error" hidden={!detailQuery.error && !workspaceError}>
          <span id="task-read-status" role="status">{detailQuery.error ? `暂时无法读取任务。${lastReadForTask ? `显示上次成功读取（${formatTime(lastReadForTask.toISOString())}）的状态。` : ''}` : workspaceError ? `工作区暂时无法更新，但任务详情仍可用。${lastReadForTask ? `显示上次成功读取（${formatTime(lastReadForTask.toISOString())}）的状态。` : ''}` : ''}</span>
          <button id="task-read-retry" className="text-button" type="button" onClick={() => void refreshAll()}>重试</button>
        </div>
        <div id="task-detail-tabs" className="detail-tabs" role="tablist" aria-label="任务详情视图">
          {panes.map(item => <button key={item} id={`task-tab-${item}`} type="button" role="tab" data-task-pane={item} aria-selected={pane === item} aria-controls="task-pane" tabIndex={pane === item ? 0 : -1} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); const next = panes[(panes.indexOf(item) + (event.key === 'ArrowRight' ? 1 : panes.length - 1)) % panes.length]!; setPane(next); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`#task-detail-tabs [data-task-pane="${next}"]`)?.focus()); } }} onClick={() => setPane(item)}>{item === 'overview' ? '当前状态' : item === 'conversation' ? '任务对话' : '完整工作记录'}</button>)}
        </div>
        <div className="task-detail-columns" role="tabpanel" id="task-pane" aria-labelledby={`task-tab-${pane}`}>
          <aside className="task-participants">
            <div className="section-heading"><h3>参与者</h3></div>
            <div id="task-participant-list">{participants.map(participant => <div className="participant-card" key={participant.sessionId}><div><strong>{participant.name}</strong><span className={`status-tag ${participant.status}`}>{participantStatusLabels[participant.status]}</span></div><p>{participant.action}</p></div>)}</div>
          </aside>
          <section className="task-evidence">
            <div id="task-current" className="current-hero"><strong>{task?.archivedAt ? '已归档，请先取消归档' : browserUncertainBlocked ? '动作结果待核对' : task?.paused ? '已暂停，可调整并继续' : task?.pending.length ? '等待你处理' : task?.failure ? '模型请求失败' : task?.error ?? task?.action ?? (task ? taskStatusLabels[task.status] : '')}</strong>{task && !task.archivedAt && (task.paused || task.pending.length) && task.action ? <span className="muted small">最近动作：{task.action}</span> : null}<span className="muted small">{participants.length} 位参与者 · 最近更新 {formatTime(task?.updatedAt)}</span></div>
            {task ? <ModelFailureRecovery task={task} draftKey={draftKey} composerId="task-message"
              browserOutcomeUnknown={browserUncertain} browserOutcomeReviewed={summary?.browserOutcomeReviewedRunId === outcomeRunId}
              onInspect={() => showWorkRecord(true)}
              onReviewOutcome={reviewBrowserOutcome}
              onLoadRequest={() => setPane('conversation')} /> : null}
            <section className="compact-participants"><h3>参与者</h3><div id="task-participant-summary">{participants.slice(0, 2).map(participant => <p key={participant.sessionId}><strong>{participant.name}</strong> · {participantStatusLabels[participant.status]} · {participant.action}</p>)}</div><details id="task-participant-more" hidden={participants.length <= 2}><summary>更多参与者</summary><div id="task-participant-rest">{participants.slice(2).map(participant => <p key={participant.sessionId}><strong>{participant.name}</strong> · {participantStatusLabels[participant.status]} · {participant.action}</p>)}</div></details></section>
            <div className="section-heading result-heading"><h3>最新成果</h3></div>
            <div id="task-result" className="task-result">{result ? <><p className="task-result-copy">{result.result}</p><p className="muted small">{participants.find(participant => participant.sessionId === result.agentId)?.name ?? 'Agent'} · {formatTime(result.finishedAt ?? result.startedAt)}</p></> : <p className="muted empty-note">暂无可确认的成果汇报。</p>}<div className="task-result-actions">{latest ? <button type="button" className="text-button" data-result-pane="conversation" onClick={() => { setPane('conversation'); requestAnimationFrame(() => document.querySelector<HTMLElement>('#task-messages [data-latest-reply]')?.focus()); }}>查看最新 Agent 回复</button> : null}<button type="button" className="text-button" data-result-pane="evidence" onClick={() => showWorkRecord(true)}>打开工作记录</button></div></div>
            <div className="section-heading progress-heading"><h3 id="task-events-label">{pane === 'overview' ? '最新进展' : '完整工作记录'}</h3></div>
            <div id="task-events" className="task-events">{visibleEvents.length ? visibleEvents.map(event => <article className={`work-event ${event.kind}`} key={event.id}><span className="event-dot" aria-hidden="true" /><div className="event-body"><div className="event-meta"><span>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Agent'}</span><time>{formatTime(event.at)}</time></div><p>{event.text}</p>{event.interaction?.phase === 'answered' ? <div className="text-block small">{JSON.stringify(event.interaction.answer)}</div> : null}</div></article>) : <EmptyNote>暂无执行记录</EmptyNote>}</div>
            <div className="section-heading screenshot-heading"><h3>静态截图</h3></div>
            <div id="task-screenshots">{shots.length ? shots.slice(-4).map(({ event, path }) => {
              const key = `${taskId}/${event.agentId}/${event.id}/${path}`;
              return <figure key={key}><button className="screenshot-load" data-shot-event={event.id} data-shot-session={event.agentId} data-shot-path={path} onClick={async () => {
                const requestedTaskId = taskId;
                const generation = dialogGeneration.current;
                if (!requestedTaskId) return;
                try {
                  const src = screenshots[key] ?? await api.getTaskScreenshot({
                    taskId: requestedTaskId, sessionId: event.agentId, eventId: event.id, path,
                  });
                  if (!isCurrent(requestedTaskId, generation)) return;
                  setScreenshots(current => ({ ...current, [key]: src }));
                } catch (cause) {
                  if (isCurrent(requestedTaskId, generation)) {
                    setTaskError(cause instanceof Error ? cause.message : '截图读取失败。');
                  }
                }
              }}>{screenshots[key] ? <img src={screenshots[key]} alt="此任务实际浏览器静态截图" /> : <span>查看静态截图 · {formatTime(event.at)}</span>}</button><figcaption>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Agent'}</figcaption></figure>;
            }) : <EmptyNote>尚无浏览器截图</EmptyNote>}</div>
          </section>
          <section className="task-conversation">
            <div className="section-heading"><h3>任务对话</h3><button id="task-export" className="button" type="button" disabled={!latest} onClick={() => {
              if (!latest || !detail) return;
              const blob = new Blob([`# ${detail.task.title}\n\nAgent：${latest.agentName}\n时间：${latest.at}\n\n${latest.text}\n`], { type: 'text/markdown;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `Agent回复-${detail.task.id}.md`;
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}>导出最新 Agent 回复</button></div>
            <MessageList messages={detail?.messages ?? []} active={pane === 'conversation'} />
            <form id="task-chat-form" className="task-chat-form" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
              <div className="conversation-target"><label htmlFor="task-target">发送给</label><Select value={targetValue} onValueChange={setTarget}><SelectTrigger id="task-target" aria-label="任务消息接收者"><SelectValue /></SelectTrigger><SelectContent>{participants.map(participant => <SelectItem key={participant.sessionId} value={participant.sessionId}>{participant.name}{participant.sessionId === task?.primarySessionId ? '（默认）' : ''}</SelectItem>)}</SelectContent></Select></div>
              <Textarea id="task-message" rows={2} maxLength={20000} aria-label="当前任务消息" placeholder="补充要求或定向询问参与者…" value={draft} onChange={event => setDraft(draftKey, event.target.value)} onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void sendMessage(); } }} />
              <div className="composer-footer"><span id="task-send-hint" className="muted small">{sendHint}</span><button id="task-view-pending" className="text-button" type="button" hidden={!task?.pending.length} onClick={() => { setPane('overview'); requestAnimationFrame(() => document.querySelector<HTMLFormElement>('#task-pending form')?.focus()); }}>查看待办</button>{transaction && !sending && !sendOperation ? <button className="text-button" type="button" disabled={checkingSend} onClick={() => void checkUncertainSend()}>{checkingSend ? '核对中…' : '核对发送结果'}</button> : null}<button id="task-send" className="button primary" type="submit" disabled={!canSend || sending}>{sending || sendOperation === 'sending' ? '发送中…' : '发送'}</button></div>
            </form>
          </section>
          <aside className="task-action-rail">
            <div className="section-heading"><h3>需要你处理</h3></div>
            <div id="task-pending" className="task-pending">{task ? task.archivedAt
              ? <EmptyNote>请先取消归档，再处理待办。</EmptyNote>
              : managing
                ? <EmptyNote>任务操作进行中，请稍候。</EmptyNote>
                : <PendingForms task={task} taskId={task.id} blocked={browserUncertainBlocked} onDone={refreshAll} onLater={close} /> : null}</div>
            <details className="execution-details"><summary>执行详情</summary><div id="task-execution">{participants.map(participant => <div className="execution-row" key={participant.sessionId}><div><strong>{participant.name}</strong><span>{participant.action} · {participant.model.provider} / {participant.model.model} · {participant.model.thinkingLevel}</span></div><span className="execution-state">{participantStatusLabels[participant.status]}</span></div>)}</div></details>
            <details className="execution-details" open><summary>任务操作</summary>
              {renaming ? <form className="task-rename-form" onSubmit={event => { event.preventDefault(); void renameTask(); }}><label htmlFor="task-rename">任务标题</label><Textarea id="task-rename" rows={2} maxLength={160} value={renameTitle} onChange={event => setRenameTitle(event.target.value)} autoFocus /><div className="dialog-actions"><button className="button" type="button" onClick={() => setRenaming(false)}>取消</button><button id="task-rename-save" className="button primary" type="submit" disabled={managing || !renameTitle.trim()}>{managing ? '保存中…' : '保存名称'}</button></div></form>
                : <button id="task-rename" className="button" type="button" disabled={!detailReady || !!detailQuery.isError} onClick={() => { setRenameTitle(task?.title ?? ''); setRenaming(true); }}>重命名任务</button>}
              {!task?.archivedAt && hasTaskProcess
                ? <button id="task-exit" className="button" type="button" disabled={!detailReady || !!detailQuery.isError || managing} onClick={() => void exitTask()}>退出任务进程</button>
                : !task?.archivedAt ? <p id="task-exit-unavailable" className="muted small">Agent 进程已退出，无需退出。</p> : null}
              <button id="task-archive" className="button" type="button" disabled={!detailReady || !!detailQuery.isError || managing} onClick={() => void toggleArchive()}>{managing ? '处理中…' : task?.archivedAt ? '取消归档' : '归档任务'}</button>
              <button id="task-delete" className="button danger-text" type="button" disabled={!detailReady || !!detailQuery.isError || managing} onClick={() => void deleteTask()}>删除任务</button>
            </details>
          </aside>
        </div>
        </DialogContent>
      </Dialog>
      <Dialog open={interventionOpen} onOpenChange={next => { if (!next && !sending) setInterventionOpen(false); }}>
        <DialogContent id="intervention-dialog" aria-labelledby="intervention-title" aria-describedby="intervention-description" showCloseButton={false}>
          <header className="dialog-heading"><DialogTitle asChild><h2 id="intervention-title">{task?.paused ? '任务已暂停' : '核对任务调整'}</h2></DialogTitle><button className="icon-button" type="button" data-close="intervention-dialog" aria-label="关闭介入窗口" disabled={sending} onClick={() => setInterventionOpen(false)}>×</button></header>
          <DialogDescription id="intervention-description" className="sr-only">{interventionTransaction ? '核对此前调整的提交结果' : '任务暂停后补充调整要求并继续执行'}</DialogDescription>
        <form id="intervention-form" className="editor-body" onSubmit={event => {
          event.preventDefault();
          if (interventionTransaction?.phase === 'not-applied') void retryIntervention();
          else if (!interventionTransaction) void intervene();
        }}>
          <label htmlFor="intervention-text">补充或调整要求</label>
          <Textarea id="intervention-text" rows={3} maxLength={4000} placeholder="说明接下来怎样调整…" value={interventionText} disabled={interventionTextLocked} onChange={event => {
            if (interventionTransaction?.phase === 'not-applied') clearSend(interventionTransaction.draftKey, interventionTransaction.requestId);
            setInterventionText(event.target.value);
            setInterventionError('');
            if (task) setDraft(`${task.id}/intervene`, event.target.value);
          }} />
          {interventionBlocked ? <p className="muted small">浏览器动作结果待核对；先关闭此窗口，查看工作记录与截图并确认后再继续。</p> : null}
          <p id="intervention-error" className="inline-error" role="alert" hidden={!interventionDisplayError}>{interventionDisplayError}</p>
          <div className="dialog-actions">
            <button type="button" className="button" data-close="intervention-dialog" disabled={sending} onClick={() => setInterventionOpen(false)}>{task?.paused ? '保持暂停' : '关闭'}</button>
            {interventionTransaction && interventionTransaction.phase !== 'not-applied' ? (
              <button id="intervention-check" className="button primary" type="button" disabled={sending || checkingIntervention} onClick={() => void checkIntervention()}>
                {sending ? '提交中…' : checkingIntervention ? '核对中…' : '核对调整结果'}
              </button>
            ) : interventionTransaction?.phase === 'not-applied' ? (
              <button id="intervention-retry" className="button primary" type="button" disabled={sending || managing || interventionBlocked || !!task?.archivedAt} onClick={() => void retryIntervention()}>
                {sending ? '提交中…' : task?.archivedAt ? '请先取消归档，再重试调整' : interventionBlocked ? '先核对浏览器结果' : '使用原标识重试'}
              </button>
            ) : (
              <button id="intervention-submit" className="button primary" type="submit" disabled={sending || managing || !!task?.archivedAt || interventionBlocked || !interventionText.trim()}>发送并继续</button>
            )}
          </div>
        </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
