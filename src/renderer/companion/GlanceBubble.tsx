import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Expand, Message, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { selectPendingInterventions, selectWorkTasks, useAppStore } from '../store/app-store.ts';

function plainSummary(text: string): string {
  return text.replace(/```[^\n]*\n?/g, ' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-|: ]{3,}\s*$/gm, ' ').replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(/[|*_~`]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function GlanceBubble() {
  const workspace = useAppStore(state => state.workspace);
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [answerMap, setAnswerMap] = useState<Record<string, string>>({});
  const [answersMap, setAnswersMap] = useState<Record<string, Record<string, { optionId?: string; text?: string }>>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const companionState = useAppStore(state => state.companionState);
  const homeTaskId = companionState?.homeTaskId ?? null;
  const [pendingIndex, setPendingIndex] = useState(0);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const lastSizeRef = useRef({ width: 368, height: 224 });
  const tasks = selectWorkTasks(workspace?.tasks ?? [], homeTaskId).filter(task => task.archivedAt === null);
  const allPending = selectPendingInterventions(tasks, homeTaskId);
  const currentPendingIndex = allPending.length ? Math.min(pendingIndex, allPending.length - 1) : 0;
  const pending = allPending[currentPendingIndex];
  const sorted = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const unreadTask = sorted.find(item => companionState?.unreadTaskIds?.includes(item.id));
  const task = tasks.find(item => item.id === pending?.taskId) ?? unreadTask ?? sorted.find(item => details[item.id]?.messages.some(message => message.role === 'assistant') || details[item.id]?.events.some(event => event.browserAction?.screenshot)) ?? sorted[0];
  const request = pending?.kind === 'input' ? task?.pending.find(item => item.sessionId === pending.sessionId && item.request?.requestId === pending.requestId)?.request : null;
  const requestKey = pending?.requestId ? `${pending.taskId}:${pending.sessionId}:${pending.requestId}` : '';
  const answer = requestKey ? (answerMap[requestKey] ?? '') : '';
  const answers = requestKey ? (answersMap[requestKey] ?? {}) : {};
  const answersDirty = Boolean(answer.trim())
    || Object.values(answers).some(value => Boolean(value.optionId || value.text?.trim()));
  // 待办与未读交付属于 active 纸条：失焦时保留，避免切到浏览器后丢失待处理事项。
  const bubbleProtected = answersDirty || Boolean(pending) || Boolean(unreadTask);
  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: bubbleProtected }).catch(() => {});
  }, [bubbleProtected]);
  useEffect(() => () => {
    // 测试或窗口销毁时桥接可能已移除，清理草稿标记失败不应抛出。
    try { void getDesktopApi().setCompanionDraftDirty({ dirty: false }).catch(() => {}); } catch { /* bridge torn down */ }
  }, []);
  const setAnswer = (next: string) => {
    if (!requestKey) return;
    setAnswerMap(current => ({ ...current, [requestKey]: next }));
  };
  const setAnswers = (
    updater: (current: Record<string, { optionId?: string; text?: string }>) => Record<string, { optionId?: string; text?: string }>,
  ) => {
    if (!requestKey) return;
    setAnswersMap(current => ({ ...current, [requestKey]: updater(current[requestKey] ?? {}) }));
  };
  const reply = task ? details[task.id]?.messages.filter(message => message.role === 'assistant').at(-1)?.text : undefined;

  useEffect(() => {
    setError('');
  }, [pending?.taskId, pending?.requestId, pending?.planId]);

  useEffect(() => {
    if (task && !details[task.id]) void refreshTask(task.id).catch(() => {});
  }, [task?.id, details, refreshTask]);
  const artifact = task ? [...(details[task.id]?.events ?? [])].reverse().find(event => event.browserAction?.screenshot) : undefined;
  const imagePath = artifact?.browserAction?.screenshot;
  useEffect(() => {
    let active = true; setThumbnail(null);
    if (task && artifact && imagePath) void getDesktopApi().getTaskScreenshot({ taskId: task.id, sessionId: artifact.agentId, eventId: artifact.id, path: imagePath }).then(image => { if (active) setThumbnail(image); }).catch(() => {});
    return () => { active = false; };
  }, [task?.id, artifact?.id, imagePath]);

  const questionCount = request?.kind === 'questions' ? request.questions.length : 0;
  const requestKind = request?.kind;
  const pendingKind = pending?.kind;
  useEffect(() => {
    const width = questionCount > 0 ? 396 : 368;
    const baseHeight = requestKind === 'questions'
      ? Math.min(420, Math.max(248, 178 + questionCount * 82))
      : requestKind === 'input' ? 268
        : requestKind === 'confirmation' ? 252
          : pendingKind === 'plan' ? 252
            : pendingKind === 'needs_review' ? 240
              : 224;
    const height = Math.min(420, baseHeight + (error ? 28 : 0));
    if (lastSizeRef.current.width === width && lastSizeRef.current.height === height) return;
    lastSizeRef.current = { width, height };
    void getDesktopApi().resizeCompanion?.({ width, height }).catch(() => {});
  }, [questionCount, requestKind, pendingKind, error]);

  const unreadIdsToClear = task && companionState?.unreadTaskIds?.includes(task.id) ? [task.id] : undefined;
  const preview = () => { if (task) void getDesktopApi().setCompanionMode({ mode: 'preview', taskId: task.id, focus: true, ...(unreadIdsToClear ? { clearUnreadTaskIds: unreadIdsToClear } : {}) }); };
  const openWorkbench = () => { void getDesktopApi().openMainWindow({ view: 'workbench', ...(task ? { taskId: task.id } : {}) }); };

  const perform = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    const submittedKey = requestKey;
    setBusy(true); setError('');
    try {
      await operation();
      await refreshWorkspace();
      if (task) await refreshTask(task.id);
      if (submittedKey) {
        setAnswerMap(current => { const next = { ...current }; delete next[submittedKey]; return next; });
        setAnswersMap(current => { const next = { ...current }; delete next[submittedKey]; return next; });
      }
    }
    catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };

  return (
    <section
      className="companion-card glance-bubble"
      aria-label="WALLA 纸条"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (document.querySelector('[role="dialog"], [role="listbox"], [data-radix-popper-content-wrapper]')) return;
        if (answersDirty) return;
        event.preventDefault();
        void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false });
      }}
    >
      <header>
        <strong>{task?.title ?? 'WALLA'}</strong>
        <div className="bubble-header-meta">
          {allPending.length > 1 && (
            <div className="bubble-queue-nav" aria-label="待处理队列切换">
              <button
                type="button"
                className="companion-btn companion-btn-ghost companion-icon-btn"
                aria-label="上一条待处理"
                onClick={() => setPendingIndex(current => (current - 1 + allPending.length) % allPending.length)}
              >
                <ChevronLeft size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <span className="bubble-queue-count">{currentPendingIndex + 1} / {allPending.length}</span>
              <button
                type="button"
                className="companion-btn companion-btn-ghost companion-icon-btn"
                aria-label="下一条待处理"
                onClick={() => setPendingIndex(current => (current + 1) % allPending.length)}
              >
                <ChevronRight size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          )}
          <span className={`bubble-status${pending ? ' is-waiting' : task?.status === 'failed' ? ' is-failed' : task?.status === 'succeeded' ? ' is-done' : ''}`}>
            {pending ? '等你处理' : task?.status === 'failed' ? '已失败' : task?.status === 'succeeded' ? '已完成' : task?.status === 'running' ? '执行中' : task ? '最近进展' : '就绪'}
          </span>
        </div>
      </header>
      <div className="bubble-body">
        <p className="bubble-summary">{plainSummary(pending?.summary ?? reply ?? (task ? task.error || task.action || '任务已准备好。' : '还没有任务，随时可以直接派单。'))}</p>
        {!pending && thumbnail && <button type="button" className="bubble-thumbnail" aria-label="预览交付物" onClick={preview}><img src={thumbnail} alt="任务截图" /></button>}
      </div>

      {request && pending && (
        <div className="bubble-answers">
          {request.kind === 'confirmation' && (
            <>
              <button
                type="button"
                className="companion-btn companion-btn-primary"
                disabled={busy}
                onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { confirmed: true } }))}
              >
                确认
              </button>
              <button
                type="button"
                className="companion-btn companion-btn-secondary"
                disabled={busy}
                onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { confirmed: false } }))}
              >
                拒绝
              </button>
            </>
          )}
          {request.kind !== 'questions' && request.options.map(option => (
            <button
              type="button"
              className="companion-btn companion-btn-secondary"
              key={option.id}
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { optionId: option.id } }))}
            >
              {option.label}
            </button>
          ))}
          {request.kind === 'input' && (
            <form onSubmit={event => {
              event.preventDefault();
              if (answer.trim()) void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { text: answer.trim() } }));
            }}>
              <input aria-label="快速回复" value={answer} onChange={event => setAnswer(event.target.value)} />
              <button type="submit" className="companion-btn companion-btn-primary" disabled={busy || !answer.trim()}>回复</button>
            </form>
          )}
          {request.kind === 'questions' && (
            <form className="bubble-questions" onSubmit={event => {
              event.preventDefault();
              if (request.questions.some(question => question.required && !answers[question.id]?.optionId && !answers[question.id]?.text?.trim())) {
                setError('请先完成必填问题。');
                return;
              }
              const values = request.questions.flatMap(question => {
                const value = answers[question.id];
                return value?.optionId || value?.text?.trim() ? [{ questionId: question.id, ...(value.optionId ? { optionId: value.optionId } : {}), ...(value.text?.trim() ? { text: value.text.trim() } : {}) }] : [];
              });
              if (values.length) void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { answers: values } }));
              else setError('请先填写至少一项答复。');
            }}>
              {request.questions.map(question => (
                <fieldset key={question.id}>
                  <legend>{question.prompt}</legend>
                  <div className="bubble-question-options">
                    {question.options.map(option => (
                      <button
                        type="button"
                        className="companion-btn companion-btn-secondary companion-btn-sm"
                        key={option.id}
                        aria-pressed={answers[question.id]?.optionId === option.id}
                        onClick={() => {
                          setError('');
                          setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], optionId: option.id } }));
                        }}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <input aria-label={question.prompt} value={answers[question.id]?.text ?? ''} onChange={event => {
                    setError('');
                    setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], text: event.target.value } }));
                  }} />
                </fieldset>
              ))}
              <div className="bubble-actions-inline">
                <button type="submit" className="companion-btn companion-btn-primary" disabled={busy}>回复</button>
                {request.questions.length >= 2 && task && (
                  <button type="button" className="companion-btn companion-btn-secondary companion-btn-sm" onClick={openWorkbench}>在工作台完整填写</button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      {error && <p role="alert" className="bubble-error">{error}</p>}

      <footer>
        {pending?.kind === 'plan' && pending.planId && pending.revision !== undefined && (
          <>
            <button
              type="button"
              className="companion-btn companion-btn-primary companion-btn-sm"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskPlan({ taskId: pending.taskId, sessionId: pending.sessionId, planId: pending.planId!, revision: pending.revision!, accepted: true }))}
            >
              <Check size={12} strokeWidth={1.8} aria-hidden="true" />
              <span>接受方案</span>
            </button>
            <button
              type="button"
              className="companion-btn companion-btn-secondary companion-btn-sm"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskPlan({ taskId: pending.taskId, sessionId: pending.sessionId, planId: pending.planId!, revision: pending.revision!, accepted: false }))}
            >
              <span>暂不采用</span>
            </button>
          </>
        )}
        {pending?.kind === 'needs_review' && (
          <button
            type="button"
            className="companion-btn companion-btn-primary companion-btn-sm"
            disabled={busy}
            onClick={() => void perform(() => getDesktopApi().reviewBrowserOutcome({ taskId: pending.taskId }))}
          >
            <Check size={12} strokeWidth={1.8} aria-hidden="true" />
            <span>确认结果</span>
          </button>
        )}
        {!pending && task && <button type="button" className="companion-btn companion-btn-primary companion-btn-sm" onClick={preview}>直接预览</button>}
        <button
          type="button"
          className="companion-btn companion-btn-secondary companion-btn-sm"
          onClick={openWorkbench}
        >
          <Expand size={12} strokeWidth={1.6} aria-hidden="true" />
          <span>在工作台展开</span>
        </button>
        {task && (
          <button
            type="button"
            className="companion-btn companion-btn-secondary companion-btn-sm"
            onClick={() => void getDesktopApi().setCompanionMode({ mode: 'command', taskId: task.id, focus: true, ...(unreadIdsToClear ? { clearUnreadTaskIds: unreadIdsToClear } : {}) })}
          >
            <Message size={12} strokeWidth={1.6} aria-hidden="true" />
            <span>继续追问</span>
          </button>
        )}
        <button
          type="button"
          className="companion-btn companion-btn-ghost companion-btn-sm"
          onClick={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false, ...(unreadIdsToClear ? { clearUnreadTaskIds: unreadIdsToClear } : {}) })}
        >
          <X size={12} strokeWidth={1.7} aria-hidden="true" />
          <span>收起</span>
        </button>
      </footer>
    </section>
  );
}
