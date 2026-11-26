import { useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  CheckCircle2,
  ClipboardCopy,
  FileText,
  History,
  Image as ImageIcon,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TaskDetail, TaskMessage, TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { EmptyNote } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { formatTime, participantStatusLabels, taskStatusLabels } from '../../lib/format.ts';
import { MarkdownText } from '../../lib/markdown.tsx';
import { useShell } from '../../stores/shell.ts';
import { isBrowserOutcomeBlocked, isTaskActive } from '../tasks/task-message-gate.ts';
import { ModelFailureRecovery } from './ModelFailureRecovery.tsx';
import { PendingForms } from './PendingForms.tsx';

type TaskEvent = TaskDetail['events'][number];

export type RecordsTab = 'records' | 'messages';

function latestAssistantReply(detail: TaskDetail | undefined) {
  return detail?.messages.findLast(message => message.role === 'assistant') ?? null;
}

function latestConfirmedResult(detail: TaskDetail | undefined) {
  return detail?.runs.find(run => run.status === 'succeeded' && run.result) ?? null;
}

export function hasTaskDeliverable(task: TaskSummary, detail: TaskDetail | undefined): boolean {
  return !isTaskActive(task)
    && task.pending.length === 0
    && !task.failure
    && !task.browserOutcomeUncertain
    && (Boolean(latestConfirmedResult(detail)) || (task.status === 'succeeded' && Boolean(latestAssistantReply(detail))));
}

function resultStatusTone(status: TaskSummary['status']): 'ok' | 'warn' | 'danger' | 'idle' {
  if (status === 'succeeded') return 'ok';
  if (status === 'waiting' || status === 'paused') return 'warn';
  if (status === 'failed' || status === 'cancelled' || status === 'interrupted') return 'danger';
  return 'idle';
}

function summarizeStep(event: TaskEvent): string {
  const raw = (event.browserAction?.summary || event.text || '').trim();
  if (!raw) return event.kind;
  return raw.length > 22 ? `${raw.slice(0, 21)}…` : raw;
}

function isNoisyStepEvent(event: TaskEvent): boolean {
  if (event.browserAction) return false;
  const text = event.text.trim();
  return /^Agent\s*·/.test(text)
    || /^浏览器执行(?:已开始|完成)/.test(text)
    || /^浏览器动作(?:开始|完成)$/.test(text);
}

export function MessageLog({
  messages,
  id = 'task-messages',
  active = true,
}: {
  messages: TaskMessage[];
  id?: string;
  active?: boolean;
}) {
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
    <div ref={list} id={id} className="task-messages records-panel__messages" role="log" aria-label="当前任务对话" aria-live="polite">
      {messages.length ? messages.map(message => (
        <article
          className={`task-message ${message.role}`}
          key={message.id}
          {...(message === reply ? { 'data-latest-reply': true, tabIndex: -1 } : {})}
        >
          <span className="message-avatar" aria-hidden="true">
            {message.role === 'user' ? <UserRound size={14} /> : <Bot size={14} />}
          </span>
          <div className="message-content">
            <div className="message-source">
              <strong>{message.role === 'user' ? message.senderName ?? '你' : message.agentName}</strong>
              <time>{formatTime(message.at)}</time>
            </div>
            <div className="text-block">{message.text}</div>
          </div>
        </article>
      )) : <EmptyNote>暂无任务消息</EmptyNote>}
    </div>
  );
}

/**
 * Floating deliverable result card, inline HITL pending forms, ModelFailureRecovery,
 * and on-demand expandable work-records / messages / screenshot panel replacing TaskDetailDialog.
 */
export function ResultCard({
  task,
  detail,
  detailReady,
  detailError,
  recordsOpen,
  recordsTab,
  onRecordsTabChange,
  onOpenRecords,
  onCloseRecords,
  resultDismissed,
  onDismissResult,
  pendingHidden,
  onHidePending,
  onRefreshAll,
}: {
  task: TaskSummary;
  detail?: TaskDetail;
  detailReady: boolean;
  detailError: boolean;
  recordsOpen: boolean;
  recordsTab: RecordsTab;
  onRecordsTabChange: (tab: RecordsTab) => void;
  onOpenRecords: (tab?: RecordsTab) => void;
  onCloseRecords: () => void;
  resultDismissed: boolean;
  onDismissResult: () => void;
  pendingHidden: boolean;
  onHidePending: () => void;
  onRefreshAll: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const composeNewTask = useShell(state => state.composeNewTask);
  const setDraft = useShell(state => state.setDraft);
  const startNewTask = useShell(state => state.startNewTask);
  const notify = useShell(state => state.notify);

  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [shotError, setShotError] = useState('');
  const [exiting, setExiting] = useState(false);
  const [exitError, setExitError] = useState('');
  const taskGenRef = useRef(0);
  const currentTaskRef = useRef(task.id);
  const tabRefs = useRef<Record<RecordsTab, HTMLButtonElement | null>>({
    records: null,
    messages: null,
  });
  const prevRecordsOpenRef = useRef(false);

  useEffect(() => {
    const wasOpen = prevRecordsOpenRef.current;
    prevRecordsOpenRef.current = recordsOpen;
    if (!wasOpen && recordsOpen) {
      tabRefs.current[recordsTab]?.focus();
    }
  }, [recordsOpen, recordsTab]);

  useEffect(() => {
    taskGenRef.current += 1;
    currentTaskRef.current = task.id;
    setScreenshots({});
    setShotError('');
    setExiting(false);
    setExitError('');
  }, [task.id]);

  const activeTask = isTaskActive(task);
  const browserUncertain = !!task.browserOutcomeUncertain;
  const browserUncertainBlocked = isBrowserOutcomeBlocked(task);
  const confirmedResult = latestConfirmedResult(detail);
  const latestReply = latestAssistantReply(detail);
  const composerDraftKey = `${task.id}/${task.primarySessionId}`;
  const participants = detail?.task.participants ?? task.participants;
  const hasTaskProcess = participants.some(participant =>
    ['starting', 'idle', 'running', 'stopping'].includes(participant.status));

  const workEvents = useMemo(
    () => (detail?.events ?? []).filter(event => event.kind !== 'message' && !event.usage),
    [detail?.events],
  );
  const stepPills = useMemo(() => {
    const browserSteps = workEvents.filter(event => Boolean(event.browserAction));
    if (browserSteps.length) return browserSteps.slice(-4);
    return workEvents.filter(event => !isNoisyStepEvent(event)).slice(-4);
  }, [workEvents]);
  const shots = useMemo(
    () => (detail?.events ?? []).flatMap(event => [
      ...(event.browser?.screenshots ?? []).map(path => ({ event, path })),
      ...(event.browserAction?.screenshot ? [{ event, path: event.browserAction.screenshot }] : []),
    ]),
    [detail?.events],
  );

  function isCurrent(taskId: string, generation: number) {
    return taskGenRef.current === generation && currentTaskRef.current === taskId;
  }

  async function reviewBrowserOutcome() {
    const requestedId = task.id;
    const generation = taskGenRef.current;
    const reviewed = await api.reviewBrowserOutcome({ taskId: requestedId });
    if (!isCurrent(requestedId, generation)) return;
    queryClient.setQueryData<TaskDetail>(['task', requestedId], current =>
      current ? { ...current, task: reviewed } : current);
    queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current
      ? { ...current, tasks: current.tasks.map(item => item.id === reviewed.id ? reviewed : item) }
      : current);
  }

  async function loadScreenshot(event: TaskEvent, path: string) {
    const requestedId = task.id;
    const generation = taskGenRef.current;
    const key = `${requestedId}/${event.agentId}/${event.id}/${path}`;
    if (screenshots[key]) return;
    setShotError('');
    try {
      const src = await api.getTaskScreenshot({
        taskId: requestedId,
        sessionId: event.agentId,
        eventId: event.id,
        path,
      });
      if (!isCurrent(requestedId, generation)) return;
      if (!/^data:image\/png;base64,/i.test(src)) {
        setShotError('截图格式不受支持，仅展示经核验的静态 PNG 截图。');
        return;
      }
      setScreenshots(current => ({ ...current, [key]: src }));
    } catch (cause) {
      if (isCurrent(requestedId, generation)) {
        setShotError(cause instanceof Error ? cause.message : '截图读取失败。');
      }
    }
  }

  async function exitTaskProcess() {
    if (exiting || !hasTaskProcess) return;
    const requestedId = task.id;
    const generation = taskGenRef.current;
    setExiting(true);
    setExitError('');
    try {
      await api.exitTask({ taskId: requestedId });
      if (!isCurrent(requestedId, generation)) return;
      await onRefreshAll();
    } catch (cause) {
      if (isCurrent(requestedId, generation)) {
        setExitError(cause instanceof Error ? cause.message : '退出任务进程失败。');
      }
    } finally {
      if (isCurrent(requestedId, generation)) setExiting(false);
    }
  }

  async function copySummary() {
    const text = confirmedResult?.result?.trim() || latestReply?.text?.trim() || '';
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      notify('已复制任务结果摘要');
    } catch {
      notify('请手动复制结果文本');
    }
  }

  function applyQuickPrompt(promptText: string) {
    if (useShell.getState().composeNewTask) return;
    setDraft(composerDraftKey, promptText);
    document.getElementById('message')?.focus();
  }

  function exportLatestReply() {
    if (!latestReply || !detail) return;
    const blob = new Blob(
      [`# ${detail.task.title}\n\nAgent：${latestReply.agentName}\n时间：${latestReply.at}\n\n${latestReply.text}\n`],
      { type: 'text/markdown;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Agent回复-${detail.task.id}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const showPending = task.pending.length > 0 && !pendingHidden;
  const showFailureRecovery = !!task.failure || browserUncertain;
  const hasDeliverable = hasTaskDeliverable(task, detail);
  const showDeliverable = hasDeliverable && !resultDismissed;
  const showQuickChips = !composeNewTask && !task.archivedAt && !task.pending.length && !browserUncertainBlocked;
  const showSeparateReply = !!latestReply
    && (!confirmedResult || latestReply.text.trim() !== confirmedResult.result?.trim());

  if (recordsOpen) {
    return (
      <section
        id="task-records-panel"
        className="records-panel"
        role="region"
        aria-label="任务轨迹与工作记录"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') {
            if (document.querySelector('[role="alertdialog"][data-state="open"], [role="dialog"][data-state="open"]')) return;
            event.preventDefault();
            event.stopPropagation();
            onCloseRecords();
            (document.getElementById('dock-trajectory') ?? document.getElementById('message'))?.focus();
          }
        }}
      >
        <div className="records-panel__header">
          <div className="records-panel__title-group">
            <History size={14} aria-hidden="true" />
            <strong>任务轨迹与工作记录</strong>
          </div>
          <div id="task-records-tabs" className="records-panel__tabs" role="tablist" aria-label="工作记录视图">
            {(['records', 'messages'] as const).map(tab => (
              <button
                key={tab}
                ref={node => {
                  tabRefs.current[tab] = node;
                }}
                id={`records-tab-${tab}`}
                type="button"
                role="tab"
                className="records-panel__tab"
                aria-selected={recordsTab === tab}
                aria-controls="records-tabpanel"
                tabIndex={recordsTab === tab ? 0 : -1}
                onKeyDown={event => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const next: RecordsTab = tab === 'records' ? 'messages' : 'records';
                  onRecordsTabChange(next);
                  requestAnimationFrame(() => document.getElementById(`records-tab-${next}`)?.focus());
                }}
                onClick={() => onRecordsTabChange(tab)}
              >
                {tab === 'records' ? '完整工作记录' : '对话历史'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="records-panel__close"
            aria-label="收起工作记录"
            onClick={() => {
              onCloseRecords();
              requestAnimationFrame(() => (document.getElementById('dock-trajectory') ?? document.getElementById('message'))?.focus());
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div
          id="records-tabpanel"
          className="records-panel__body"
          role="tabpanel"
          aria-labelledby={`records-tab-${recordsTab}`}
        >
          {recordsTab === 'records' ? (
            <div className="records-panel__records">
              {showFailureRecovery ? (
                <ModelFailureRecovery
                  task={task}
                  draftKey={composerDraftKey}
                  composerId="message"
                  browserOutcomeUnknown={browserUncertain}
                  browserOutcomeReviewed={!browserUncertainBlocked}
                  onInspect={() => document.getElementById('task-events-label')?.scrollIntoView?.({ block: 'center' })}
                  onReviewOutcome={reviewBrowserOutcome}
                  onLoadRequest={() => onCloseRecords()}
                />
              ) : null}

              <div className="records-panel__section">
                <div className="records-panel__section-head">
                  <h3 id="task-events-label">完整工作记录</h3>
                  <span className="muted small">{workEvents.length} 条事件</span>
                </div>
                <div id="task-events" className="task-events records-panel__events">
                  {workEvents.length ? workEvents.map(event => (
                    <article className={`work-event ${event.kind}`} key={event.id}>
                      <span className="event-dot" aria-hidden="true" />
                      <div className="event-body">
                        <div className="event-meta">
                          <span>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Browser Agent'}</span>
                          <time>{formatTime(event.at)}</time>
                        </div>
                        <p>{event.text}</p>
                        {event.interaction?.phase === 'answered' ? (
                          <div className="text-block small">{JSON.stringify(event.interaction.answer)}</div>
                        ) : null}
                      </div>
                    </article>
                  )) : <EmptyNote>暂无执行记录</EmptyNote>}
                </div>
              </div>

              <div className="records-panel__section">
                <div className="records-panel__section-head">
                  <h3>静态截图</h3>
                </div>
                <p id="shot-error" className="inline-error" role="alert" hidden={!shotError}>{shotError}</p>
                <div id="task-screenshots" className="records-panel__shots">
                  {shots.length ? shots.slice(-4).map(({ event, path }) => {
                    const key = `${task.id}/${event.agentId}/${event.id}/${path}`;
                    return (
                      <figure key={key}>
                        <button
                          type="button"
                          className="screenshot-load"
                          data-shot-event={event.id}
                          data-shot-session={event.agentId}
                          data-shot-path={path}
                          onClick={() => void loadScreenshot(event, path)}
                        >
                          {screenshots[key] ? (
                            <img src={screenshots[key]} alt="此任务实际浏览器静态截图" />
                          ) : (
                            <span>
                              <ImageIcon size={13} aria-hidden="true" />
                              查看静态截图 · {formatTime(event.at)}
                            </span>
                          )}
                        </button>
                        <figcaption>{participants.find(participant => participant.sessionId === event.agentId)?.name ?? 'Browser Agent'}</figcaption>
                      </figure>
                    );
                  }) : <EmptyNote>尚无浏览器截图</EmptyNote>}
                </div>
              </div>

              <div className="records-panel__section">
                <div className="records-panel__section-head">
                  <h3>执行进程</h3>
                  {!task.archivedAt && hasTaskProcess ? (
                    <button
                      id="task-exit"
                      type="button"
                      className="button"
                      disabled={!detailReady || detailError || exiting}
                      onClick={() => void exitTaskProcess()}
                    >
                      {exiting ? '退出中…' : '退出任务进程'}
                    </button>
                  ) : !task.archivedAt ? (
                    <span id="task-exit-unavailable" className="muted small">Agent 进程已退出，无需退出。</span>
                  ) : null}
                </div>
                <p className="inline-error" role="alert" hidden={!exitError}>{exitError}</p>
                <div id="task-execution" className="records-panel__execution">
                  {participants.map(participant => (
                    <div className="execution-row" key={participant.sessionId}>
                      <div>
                        <strong>{participant.name}</strong>
                        <span>{participant.action} · {participant.model.provider} / {participant.model.model} · {participant.model.thinkingLevel}</span>
                      </div>
                      <span className="execution-state">{participantStatusLabels[participant.status]}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="records-panel__messages-wrap">
              <div className="records-panel__section-head">
                <h3>对话历史</h3>
                <button
                  id="task-export"
                  className="button"
                  type="button"
                  disabled={!latestReply}
                  onClick={exportLatestReply}
                >
                  导出最新 Agent 回复
                </button>
              </div>
              <MessageLog messages={detail?.messages ?? []} active={recordsTab === 'messages'} />
            </div>
          )}
        </div>
      </section>
    );
  }

  if (!showPending && !showFailureRecovery && !showDeliverable) {
    return null;
  }

  return (
    <>
      {showPending ? (
        <section id="task-pending" className="pending-card" aria-label="需要你处理">
          <div className="pending-card__header">
            <strong>需要你处理 ({task.pending.length})</strong>
            <button
              type="button"
              className="pending-card__later-icon"
              aria-label="暂时收起待办"
              onClick={onHidePending}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          {task.archivedAt ? (
            <EmptyNote>请先取消归档，再处理待办。</EmptyNote>
          ) : (
            <PendingForms
              task={task}
              taskId={task.id}
              blocked={browserUncertainBlocked}
              onDone={onRefreshAll}
              onLater={onHidePending}
            />
          )}
        </section>
      ) : null}

      {showFailureRecovery ? (
        <ModelFailureRecovery
          task={task}
          draftKey={composerDraftKey}
          composerId="message"
          browserOutcomeUnknown={browserUncertain}
          browserOutcomeReviewed={!browserUncertainBlocked}
          onInspect={() => onOpenRecords('records')}
          onReviewOutcome={reviewBrowserOutcome}
        />
      ) : null}

      {showDeliverable ? (
        <section id="result-card" className="result-card" aria-label="任务结果卡">
          <header className="result-card__header">
            <div className={`result-card__status result-card__status--${resultStatusTone(task.status)}`}>
              {task.status === 'succeeded' ? <CheckCircle2 size={14} aria-hidden="true" /> : null}
              <span>{taskStatusLabels[task.status]}</span>
              {confirmedResult?.finishedAt || confirmedResult?.startedAt ? (
                <small>{formatTime(confirmedResult.finishedAt ?? confirmedResult.startedAt)}</small>
              ) : null}
            </div>

            {stepPills.length ? (
              <div className="result-card__steps" aria-label="最近执行步骤">
                {stepPills.map((event, index) => (
                  <button
                    key={event.id}
                    type="button"
                    className="result-card__step-pill"
                    onClick={() => onOpenRecords('records')}
                    title={event.text}
                  >
                    <span>{index + 1}. {summarizeStep(event)}</span>
                  </button>
                ))}
              </div>
            ) : null}

            <div className="result-card__tools">
              <button
                type="button"
                className="result-card__tool-btn"
                aria-label="复制摘要"
                title="复制摘要"
                onClick={() => void copySummary()}
              >
                <ClipboardCopy size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="result-card__tool-btn"
                aria-label="打开工作记录"
                title="打开完整工作记录"
                onClick={() => onOpenRecords('records')}
              >
                <FileText size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="result-card__tool-btn"
                aria-label="收起结果卡"
                title="收起结果卡"
                onClick={onDismissResult}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="result-card__body">
            {confirmedResult ? (
              <div id="task-result" className="result-card__confirmed">
                <MarkdownText className="result-card__copy" text={confirmedResult.result ?? ''} />
              </div>
            ) : (
              <div id="task-result" className="result-card__confirmed">
                <p className="muted empty-note">暂无可确认的成果汇报。</p>
              </div>
            )}
            {showSeparateReply && latestReply ? (
              <div className="result-card__reply">
                <div className="result-card__reply-meta">
                  <strong>{latestReply.agentName} 最新回复</strong>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onOpenRecords('messages')}
                  >
                    查看完整对话
                  </button>
                </div>
                <MarkdownText className="result-card__reply-copy" text={latestReply.text} />
              </div>
            ) : null}
          </div>

          {showQuickChips ? (
            <footer className="result-card__footer">
              <div className="result-card__chips">
                <button
                  type="button"
                  className="result-card__chip"
                  onClick={() => applyQuickPrompt('请补充核对上述关键信息与来源细节')}
                >
                  <Sparkles size={12} aria-hidden="true" />
                  <span>补充核对细节</span>
                </button>
                <button
                  type="button"
                  className="result-card__chip"
                  onClick={() => applyQuickPrompt('请把上述结果整理为简洁要点清单')}
                >
                  <Sparkles size={12} aria-hidden="true" />
                  <span>整理为要点清单</span>
                </button>
                <button
                  type="button"
                  className="result-card__chip result-card__chip--secondary"
                  onClick={() => startNewTask({ clearTarget: true })}
                >
                  <span>从零新开任务</span>
                </button>
              </div>
            </footer>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
