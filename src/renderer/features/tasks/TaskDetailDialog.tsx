import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { useShell } from '../../stores/shell.ts';
import { taskMessageGate } from './task-message-gate.ts';

const panes = ['overview', 'conversation', 'evidence'] as const;
const EMPTY_AGENT = '__empty_agent__';
type Pane = typeof panes[number];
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

function latestReply(detail: TaskDetail | undefined) {
  return detail?.messages.findLast(message => message.role === 'assistant');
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
  })) : request.kind === 'choice' ? [{ id: '', prompt: '', required: false, options: request.options, placeholder: request.prompt }] : request.kind === 'input' ? [{ id: '', prompt: '', required: false, options: [], placeholder: request.prompt }] : [];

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

export function PendingForms({ task, taskId, onDone, onLater }: { task: TaskSummary; taskId: string; onDone: () => Promise<void>; onLater: () => void }) {
  const confirmExecution = useConfirmExecution();
  const setAnswers = useShell(state => state.setAnswers);
  const allAnswers = useShell(state => state.answers);
  const [sending, setSending] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function respond(item: PendingAction, accepted?: boolean) {
    const key = pendingKey(taskId, item);
    if (sending) return;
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
        const canSubmit = !isSending && hasAnswer(request, answers);
        return (
          <form className="pending-form" tabIndex={-1} key={key} onSubmit={event => {
            event.preventDefault();
            if (!item.plan && request?.kind !== 'confirmation') void respond(item);
          }}>
            <div className="pending-heading"><div className="pending-source">{item.agentName} · 需要你处理</div><span className="pending-kind">{item.plan ? '方案确认' : request?.kind === 'confirmation' ? '确认' : request?.kind === 'choice' || request?.kind === 'questions' ? '选择' : '补充信息'}</span></div>
            {request ? <>
              <p className="request-prompt text-block">{request.prompt}</p>
              {request.kind !== 'confirmation' ? <AnswerField request={request} formKey={key} /> : null}
              {request.kind === 'questions' ? <p className="muted small">可以先回答一部分，或说明尚未确定。</p> : null}
            </> : item.plan ? <>
              <h4>{item.plan.summary}</h4>
              <div className="text-block">{item.plan.details}</div>
              <p className="muted small">调整原因：{item.plan.reason} · 版本 {item.plan.revision}</p>
            </> : null}
            <p className="pending-error inline-error" role="alert" hidden={!errors[key]}>{errors[key]}</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={onLater}>稍后处理</button>
              {item.plan ? <><button type="button" className="button" disabled={isSending} onClick={() => void respond(item, false)}>拒绝方案</button><button type="button" className="button primary" disabled={isSending} onClick={() => void respond(item, true)}>确认方案</button></> : request?.kind === 'confirmation' ? <><button type="button" className="button" disabled={isSending} onClick={() => void respond(item, false)}>拒绝</button><button type="button" className="button primary" disabled={isSending} onClick={() => void respond(item, true)}>确认</button></> : <button className="button primary" type="submit" data-answer-submit disabled={!canSubmit}>提交回答</button>}
            </div>
          </form>
        );
      })}
    </>
  );
}

export function MessageList({ messages, id = 'task-messages' }: { messages: TaskMessage[]; id?: string }) {
  const reply = messages.findLast(message => message.role === 'assistant');
  return (
    <div id={id} className="task-messages" role="log" aria-label="当前任务群聊" aria-live="polite">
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
  const notify = useShell(state => state.notify);
  const drafts = useShell(state => state.drafts);
  const setDraft = useShell(state => state.setDraft);
  const clearDrafts = useShell(state => state.clearDrafts);
  const confirmExecution = useConfirmExecution();
  const confirmAction = useConfirmAction();
  const { shouldSend } = useUiSettings();
  const queryClient = useQueryClient();
  const [pane, setPane] = useState<Pane>('overview');
  const [target, setTarget] = useState('');
  const [joinId, setJoinId] = useState('');
  const [interventionOpen, setInterventionOpen] = useState(false);
  const [interventionText, setInterventionText] = useState('');
  const [interventionError, setInterventionError] = useState('');
  const [taskError, setTaskError] = useState('');
  const [sending, setSending] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [lastRead, setLastRead] = useState<Date | null>(null);
  const [openedAt, setOpenedAt] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const loadedId = useRef<string | null>(null);
  const dialogGeneration = useRef(0);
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
  const detailReady = !!detail && (!detailQuery.error || detailQuery.dataUpdatedAt > openedAt);
  const latest = latestReply(detail);
  const busy = workspace?.busy ?? false;
  const activeTask = active(summary);

  useEffect(() => {
    if (detailQuery.dataUpdatedAt) setLastRead(new Date(detailQuery.dataUpdatedAt));
  }, [detailQuery.dataUpdatedAt]);

  useEffect(() => {
    if (!taskId) {
      loadedId.current = null;
      dialogGeneration.current++;
      return;
    }
    originRef.current = taskOrigin;
    if (loadedId.current !== taskId) {
      const switchingOpenTask = loadedId.current !== null;
      loadedId.current = taskId;
      dialogGeneration.current++;
      setOpenedAt(Date.now());
      setPane('overview');
      setTarget('');
      setJoinId('');
      setTaskError('');
      setScreenshots({});
      setInterventionOpen(false);
      setInterventionText('');
      // Radix owns initial dialog focus; only move it when one open task replaces another.
      if (switchingOpenTask) requestAnimationFrame(() => titleRef.current?.focus());
    }
  }, [taskId, taskOrigin]);

  function close() {
    const origin = originRef.current;
    closeTask();
    setTimeout(() => {
      const fallback = document.querySelector<HTMLElement>('.task-space__details');
      (origin?.isConnected ? origin : fallback)?.focus({ preventScroll: true });
    }, 0);
  }

  async function refreshAll() {
    await Promise.all([detailQuery.refetch(), queryClient.invalidateQueries({ queryKey: ['workspace'] })]);
  }

  const task = summary;
  const participants = task?.participants ?? [];
  const targetValue = participants.some(participant => participant.sessionId === target) ? target : task?.primarySessionId ?? '';
  const draftKey = `${taskId ?? ''}/${targetValue}`;
  const draft = drafts[draftKey] ?? '';
  const archivedDefinitionIds = new Set(workspace?.agents.filter(agent => agent.archived).map(agent => agent.id) ?? []);
  const messageGate = taskMessageGate(task, targetValue, archivedDefinitionIds, busy);
  const canSend = messageGate.allowed && !sending && !!draft.trim();
  const sendHint = messageGate.reason;
  const events = (detail?.events ?? []).filter(event => event.kind !== 'message' && !event.usage);
  const visibleEvents = pane === 'overview' ? events.slice(-4) : events;
  const shots = (detail?.events ?? []).flatMap(event => (event.browser?.screenshots ?? []).map(path => ({ event, path })));

  async function pauseAndIntervene() {
    if (!task || (!task.paused && !activeTask) || pausing) return;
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
      setInterventionError('');
      setInterventionOpen(true);
    } catch (cause) {
      setTaskError(cause instanceof Error ? cause.message : '暂停任务失败。');
    } finally {
      setPausing(false);
    }
  }

  async function intervene() {
    if (!task || !interventionText.trim() || sending) return;
    setSending(true);
    try {
      if (!await confirmExecution()) return;
      await api.interveneTask({ taskId: task.id, text: interventionText.trim() });
      setDraft(`${task.id}/intervene`, '');
      setInterventionOpen(false);
      await refreshAll();
    } catch (cause) {
      setInterventionError(cause instanceof Error ? cause.message : '提交调整失败。');
    } finally {
      setSending(false);
    }
  }

  async function sendMessage() {
    if (!task || !canSend) return;
    const submitted = draft;
    setSending(true);
    setTaskError('');
    try {
      if (!await confirmExecution()) return;
      await api.sendTaskMessage({ taskId: task.id, sessionId: targetValue || undefined, text: submitted.trim() });
      if (useShell.getState().drafts[draftKey] === submitted) setDraft(draftKey, '');
      await refreshAll();
    } catch (cause) {
      setTaskError(cause instanceof Error ? cause.message : '发送失败。');
    } finally {
      setSending(false);
    }
  }

  async function exitTask() {
    if (!task) return;
    try {
      await api.exitTask({ taskId: task.id });
      await refreshAll();
    } catch (cause) {
      setTaskError(cause instanceof Error ? cause.message : '退出任务失败。');
    }
  }

  async function deleteTask() {
    if (!task || activeTask) return;
    const targetId = task.id;
    const generation = dialogGeneration.current;
    if (!await confirmAction({ title: '删除此任务？', description: '将删除此任务的本地记录。项目源码与历史运行文件保留，已发生的用量统计仍保留。此操作无法撤销。', confirmLabel: '删除任务' })) return;
    if (useShell.getState().taskId !== targetId || generation !== dialogGeneration.current) return;
    try {
      await api.deleteTask({ taskId: targetId });
      clearDrafts(`${targetId}/`);
      close();
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
    } catch (cause) {
      setTaskError(cause instanceof Error ? cause.message : '删除任务失败。');
    }
  }

  return (
    <>
      <Dialog open={!!taskId} onOpenChange={next => { if (!next) close(); }}>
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
          <div><span id="task-project" className="muted small">{detailReady ? workspace?.projects.find(project => project.id === task?.projectId)?.name ?? '' : ''}</span><DialogTitle asChild><h2 id="task-title" ref={titleRef} tabIndex={-1}>{task?.title ?? '正在读取任务…'}</h2></DialogTitle></div>
          <div className="header-actions">
            <span id="task-state" className={`status-tag ${task?.status ?? ''}`}>{task ? taskStatusLabels[task.status] : ''}</span>
            <button id="task-evidence-pending" className="button" type="button" hidden={!task?.pending.length || pane !== 'evidence'} onClick={() => { setPane('overview'); requestAnimationFrame(() => document.querySelector<HTMLFormElement>('#task-pending form')?.focus()); }}>查看待办</button>
            <button id="task-pause" className="button" type="button" hidden={!task?.paused && !activeTask} disabled={pausing} onClick={() => void pauseAndIntervene()}>{task?.paused ? '调整并继续' : '暂停'}</button>
            <button className="icon-button" type="button" data-close="task-dialog" aria-label="关闭任务详情" onClick={close}>×</button>
          </div>
        </header>
        <p id="task-error" className="inline-error" role="alert" hidden={!taskError}>{taskError}</p>
        <div id="task-read-error" className="task-read-error" hidden={!detailQuery.error && !workspaceError}>
          <span id="task-read-status" role="status">{detailQuery.error ? '暂时无法读取任务' : workspaceError ? `工作区暂时无法更新，但任务详情仍可用。${lastRead ? `显示上次成功读取（${formatTime(lastRead.toISOString())}）的状态。` : ''}` : ''}</span>
          <button id="task-read-retry" className="text-button" type="button" onClick={() => void refreshAll()}>重试</button>
        </div>
        <div id="task-detail-tabs" className="detail-tabs" role="tablist" aria-label="任务详情视图">
          {panes.map(item => <button key={item} id={`task-tab-${item}`} type="button" role="tab" data-task-pane={item} aria-selected={pane === item} aria-controls="task-pane" tabIndex={pane === item ? 0 : -1} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); const next = panes[(panes.indexOf(item) + (event.key === 'ArrowRight' ? 1 : panes.length - 1)) % panes.length]!; setPane(next); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`#task-detail-tabs [data-task-pane="${next}"]`)?.focus()); } }} onClick={() => setPane(item)}>{item === 'overview' ? '当前状态' : item === 'conversation' ? '任务群聊' : '完整工作记录'}</button>)}
        </div>
        <div className="task-detail-columns" role="tabpanel" id="task-pane" aria-labelledby={`task-tab-${pane}`}>
          <aside className="task-participants">
            <div className="section-heading"><h3>参与者</h3></div>
            <div id="task-participant-list">{participants.map(participant => <div className="participant-card" key={participant.sessionId}><div><strong>{participant.name}</strong><span className={`status-tag ${participant.status}`}>{participantStatusLabels[participant.status]}</span></div><p>{participant.action}</p></div>)}</div>
            <div className="join-agent"><Select value={joinId || EMPTY_AGENT} onValueChange={value => setJoinId(value === EMPTY_AGENT ? '' : value)}><SelectTrigger id="task-add-agent" aria-label="选择加入任务的 Agent"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={EMPTY_AGENT} disabled>添加 Agent…</SelectItem>{workspace?.agents.filter(agent => !agent.archived && !participants.some(participant => participant.definitionId === agent.id)).map(agent => <SelectItem value={agent.id} key={agent.id}>{agent.name}</SelectItem>)}</SelectContent></Select><button id="task-join" className="text-button" type="button" disabled={!task || !joinId} onClick={async () => {
              if (!task || !joinId) return;
              try { await api.addTaskAgent({ taskId: task.id, definitionId: joinId }); setJoinId(''); await refreshAll(); } catch (cause) { setTaskError(cause instanceof Error ? cause.message : '加入 Agent 失败。'); }
            }}>加入</button></div>
          </aside>
          <section className="task-evidence">
            <div id="task-current" className="current-hero"><strong>{task?.paused ? '已暂停，可调整并继续' : task?.pending.length ? '等待你处理' : task?.error ?? task?.action ?? (task ? taskStatusLabels[task.status] : '')}</strong>{task && (task.paused || task.pending.length) && task.action ? <span className="muted small">最近动作：{task.action}</span> : null}<span className="muted small">{participants.length} 位参与者 · 最近更新 {formatTime(task?.updatedAt)}</span></div>
            <section className="compact-participants"><h3>参与者</h3><div id="task-participant-summary">{participants.slice(0, 2).map(participant => <p key={participant.sessionId}><strong>{participant.name}</strong> · {participantStatusLabels[participant.status]} · {participant.action}</p>)}</div><details id="task-participant-more" hidden={participants.length <= 2}><summary>更多参与者</summary><div id="task-participant-rest">{participants.slice(2).map(participant => <p key={participant.sessionId}><strong>{participant.name}</strong> · {participantStatusLabels[participant.status]} · {participant.action}</p>)}</div></details></section>
            <div className="section-heading result-heading"><h3>最新成果</h3></div>
            <div id="task-result" className="task-result"><p className="muted empty-note">暂无可确认的成果汇报。</p><div className="task-result-actions">{latest ? <button type="button" className="text-button" data-result-pane="conversation" onClick={() => { setPane('conversation'); requestAnimationFrame(() => document.querySelector<HTMLElement>('#task-messages [data-latest-reply]')?.focus()); }}>查看最新 Agent 回复</button> : null}<button type="button" className="text-button" data-result-pane="evidence" onClick={() => { setPane('evidence'); requestAnimationFrame(() => document.querySelector<HTMLElement>('#task-detail-tabs [data-task-pane="evidence"]')?.focus()); }}>打开工作记录</button></div></div>
            <div className="section-heading progress-heading"><h3 id="task-events-label">{pane === 'overview' ? '最新进展' : '完整工作记录'}</h3></div>
            <div id="task-events" className="task-events">{visibleEvents.length ? visibleEvents.map(event => <article className={`work-event ${event.kind}`} key={event.id}><span className="event-dot" aria-hidden="true" /><div className="event-body"><div className="event-meta"><span>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Agent'}</span><time>{formatTime(event.at)}</time></div><p>{event.text}</p>{event.interaction?.phase === 'answered' ? <div className="text-block small">{JSON.stringify(event.interaction.answer)}</div> : null}</div></article>) : <EmptyNote>暂无执行记录</EmptyNote>}</div>
            <div className="section-heading screenshot-heading"><h3>静态截图</h3></div>
            <div id="task-screenshots">{shots.length ? shots.slice(-4).map(({ event, path }) => {
              const key = `${taskId}/${event.agentId}/${event.id}/${path}`;
              return <figure key={key}><button className="screenshot-load" data-shot-event={event.id} data-shot-session={event.agentId} data-shot-path={path} onClick={async () => {
                try {
                  const src = screenshots[key] ?? await api.getTaskScreenshot({ taskId: taskId!, sessionId: event.agentId, eventId: event.id, path });
                  setScreenshots(current => ({ ...current, [key]: src }));
                } catch (cause) { setTaskError(cause instanceof Error ? cause.message : '截图读取失败。'); }
              }}>{screenshots[key] ? <img src={screenshots[key]} alt="此任务实际浏览器静态截图" /> : <span>查看静态截图 · {formatTime(event.at)}</span>}</button><figcaption>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Agent'}</figcaption></figure>;
            }) : <EmptyNote>尚无浏览器截图</EmptyNote>}</div>
          </section>
          <section className="task-conversation">
            <div className="section-heading"><h3>任务群聊</h3><button id="task-export" className="button" type="button" disabled={!latest} onClick={() => {
              if (!latest || !detail) return;
              const blob = new Blob([`# ${detail.task.title}\n\nAgent：${latest.agentName}\n时间：${latest.at}\n\n${latest.text}\n`], { type: 'text/markdown;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `Agent回复-${detail.task.id}.md`;
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}>导出最新 Agent 回复</button></div>
            <MessageList messages={detail?.messages ?? []} />
            <form id="task-chat-form" className="task-chat-form" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
              <div className="conversation-target"><label htmlFor="task-target">发送给</label><Select value={targetValue} onValueChange={setTarget}><SelectTrigger id="task-target" aria-label="任务消息接收者"><SelectValue /></SelectTrigger><SelectContent>{participants.map(participant => <SelectItem key={participant.sessionId} value={participant.sessionId}>{participant.name}{participant.sessionId === task?.primarySessionId ? '（默认）' : ''}{archivedDefinitionIds.has(participant.definitionId) ? '（已停用）' : ''}</SelectItem>)}</SelectContent></Select></div>
              <Textarea id="task-message" rows={2} maxLength={20000} aria-label="当前任务消息" placeholder="补充要求或定向询问参与者…" value={draft} onChange={event => setDraft(draftKey, event.target.value)} onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void sendMessage(); } }} />
              <div className="composer-footer"><span id="task-send-hint" className="muted small">{sendHint}</span><button id="task-view-pending" className="text-button" type="button" hidden={!task?.pending.length} onClick={() => { setPane('overview'); requestAnimationFrame(() => document.querySelector<HTMLFormElement>('#task-pending form')?.focus()); }}>查看待办</button><button id="task-send" className="button primary" type="submit" disabled={!canSend || sending}>{sending ? '发送中…' : '发送'}</button></div>
            </form>
          </section>
          <aside className="task-action-rail">
            <div className="section-heading"><h3>需要你处理</h3></div>
            <div id="task-pending" className="task-pending">{task ? <PendingForms task={task} taskId={task.id} onDone={refreshAll} onLater={close} /> : null}</div>
            <details className="execution-details"><summary>执行详情</summary><div id="task-execution">{participants.map(participant => <div className="execution-row" key={participant.sessionId}><div><strong>{participant.name}</strong><span>{participant.action} · {participant.role} · {participant.model.provider} / {participant.model.model} · {participant.model.thinkingLevel}</span></div><span className="execution-state">{participantStatusLabels[participant.status]}</span></div>)}</div></details>
            <details className="execution-details"><summary>任务操作</summary><button id="task-exit" className="button" type="button" disabled={!detailReady} onClick={() => void exitTask()}>退出任务进程</button><button id="task-delete" className="button danger-text" type="button" disabled={!detailReady || activeTask} onClick={() => void deleteTask()}>删除任务</button></details>
          </aside>
        </div>
        </DialogContent>
      </Dialog>
      <Dialog open={interventionOpen} onOpenChange={setInterventionOpen}>
        <DialogContent id="intervention-dialog" aria-labelledby="intervention-title" aria-describedby="intervention-description" showCloseButton={false}>
          <header className="dialog-heading"><DialogTitle asChild><h2 id="intervention-title">任务已暂停</h2></DialogTitle><button className="icon-button" type="button" data-close="intervention-dialog" aria-label="关闭介入窗口" onClick={() => setInterventionOpen(false)}>×</button></header>
          <DialogDescription id="intervention-description" className="sr-only">任务暂停后补充调整要求并继续执行</DialogDescription>
        <form id="intervention-form" className="editor-body" onSubmit={event => { event.preventDefault(); void intervene(); }}>
          <label htmlFor="intervention-text">补充或调整要求</label>
          <Textarea id="intervention-text" rows={3} maxLength={4000} placeholder="说明接下来怎样调整…" value={interventionText} onChange={event => { setInterventionText(event.target.value); if (task) setDraft(`${task.id}/intervene`, event.target.value); }} />
          <p id="intervention-error" className="inline-error" role="alert" hidden={!interventionError}>{interventionError}</p>
          <div className="dialog-actions"><button type="button" className="button" data-close="intervention-dialog" onClick={() => setInterventionOpen(false)}>保持暂停</button><button id="intervention-submit" className="button primary" type="submit" disabled={sending || !interventionText.trim()}>发送并继续</button></div>
        </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
