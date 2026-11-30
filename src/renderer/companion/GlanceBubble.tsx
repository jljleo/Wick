import { useEffect, useState } from 'react';
import { Check, Expand, Message, X } from 'reicon-react';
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
  const [answer, setAnswer] = useState('');
  const [answers, setAnswers] = useState<Record<string, { optionId?: string; text?: string }>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const homeTaskId = useAppStore(state => state.companionState?.homeTaskId ?? null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const tasks = selectWorkTasks(workspace?.tasks ?? [], homeTaskId).filter(task => task.archivedAt === null);
  const pending = selectPendingInterventions(tasks)[0];
  const sorted = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const task = tasks.find(item => item.id === pending?.taskId) ?? sorted.find(item => details[item.id]?.messages.some(message => message.role === 'assistant') || details[item.id]?.events.some(event => event.browser?.screenshots.length)) ?? sorted[0];
  const request = pending?.kind === 'input' ? task?.pending.find(item => item.sessionId === pending.sessionId && item.request?.requestId === pending.requestId)?.request : null;
  const reply = task ? details[task.id]?.messages.filter(message => message.role === 'assistant').at(-1)?.text : undefined;

  useEffect(() => {
    if (task && !details[task.id]) void refreshTask(task.id).catch(() => {});
  }, [task?.id, details, refreshTask]);
  const artifact = task ? details[task.id]?.events.find(event => event.browser?.screenshots.length) : undefined;
  const imagePath = artifact?.browser?.screenshots[0];
  useEffect(() => {
    let active = true; setThumbnail(null);
    if (task && artifact && imagePath) void getDesktopApi().getTaskScreenshot({ taskId: task.id, sessionId: artifact.agentId, eventId: artifact.id, path: imagePath }).then(image => { if (active) setThumbnail(image); }).catch(() => {});
    return () => { active = false; };
  }, [task?.id, artifact?.id, imagePath]);
  const preview = () => { if (task) void getDesktopApi().setCompanionMode({ mode: 'preview', taskId: task.id, focus: true }); };

  const perform = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await operation(); await refreshWorkspace(); if (task) await refreshTask(task.id); setAnswer(''); setAnswers({}); }
    catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };

  return (
    <section className="companion-card glance-bubble" aria-label="WALLA 纸条">
      <header>
        <strong>{task?.title ?? 'WALLA'}</strong>
        <span className={`bubble-status${pending ? ' is-waiting' : task?.status === 'succeeded' ? ' is-done' : ''}`}>
          {pending ? '等你处理' : task?.status === 'succeeded' ? '已完成' : task?.status === 'running' ? '执行中' : task ? '最近进展' : '就绪'}
        </span>
      </header>
      <p className="bubble-summary">{plainSummary(pending?.summary ?? reply ?? (task ? task.action || '任务已准备好。' : '还没有任务，随时可以直接派单。'))}</p>
      {!pending && thumbnail && <button type="button" className="bubble-thumbnail" aria-label="预览交付物" onClick={preview}><img src={thumbnail} alt="任务截图" /></button>}

      {pending?.kind === 'plan' && pending.planId && pending.revision !== undefined && (
        <div className="bubble-actions-inline">
          <button
            type="button"
            className="companion-btn companion-btn-primary"
            disabled={busy}
            onClick={() => void perform(() => getDesktopApi().respondToTaskPlan({ taskId: pending.taskId, sessionId: pending.sessionId, planId: pending.planId!, revision: pending.revision!, accepted: true }))}
          >
            <Check size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>接受方案</span>
          </button>
        </div>
      )}

      {pending?.kind === 'needs_review' && (
        <div className="bubble-actions-inline">
          <button
            type="button"
            className="companion-btn companion-btn-primary"
            disabled={busy}
            onClick={() => void perform(() => getDesktopApi().reviewBrowserOutcome({ taskId: pending.taskId }))}
          >
            <Check size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>确认结果</span>
          </button>
        </div>
      )}

      {request && pending && (
        <div className="bubble-answers">
          {request.kind === 'confirmation' && (
            <button
              type="button"
              className="companion-btn companion-btn-primary"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { confirmed: true } }))}
            >
              确认
            </button>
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
              if (request.questions.some(question => question.required && !answers[question.id]?.optionId && !answers[question.id]?.text?.trim())) return;
              const values = request.questions.flatMap(question => {
                const value = answers[question.id];
                return value?.optionId || value?.text?.trim() ? [{ questionId: question.id, ...(value.optionId ? { optionId: value.optionId } : {}), ...(value.text?.trim() ? { text: value.text.trim() } : {}) }] : [];
              });
              if (values.length) void perform(() => getDesktopApi().respondToTaskRequest({ taskId: pending.taskId, sessionId: pending.sessionId, requestId: request.requestId, answer: { answers: values } }));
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
                        onClick={() => setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], optionId: option.id } }))}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <input aria-label={question.prompt} value={answers[question.id]?.text ?? ''} onChange={event => setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], text: event.target.value } }))} />
                </fieldset>
              ))}
              <button type="submit" className="companion-btn companion-btn-primary" disabled={busy}>回复</button>
            </form>
          )}
        </div>
      )}

      {error && <p role="alert" className="bubble-error">{error}</p>}

      <footer>
        {!pending && task && <button type="button" className="companion-btn companion-btn-primary companion-btn-sm" onClick={preview}>直接预览</button>}
        <button
          type="button"
          className="companion-btn companion-btn-secondary companion-btn-sm"
          onClick={() => void getDesktopApi().openMainWindow({ view: 'workbench', ...(task ? { taskId: task.id } : {}) })}
        >
          <Expand size={12} strokeWidth={1.6} aria-hidden="true" />
          <span>在工作台展开</span>
        </button>
        {task && (
          <button
            type="button"
            className="companion-btn companion-btn-secondary companion-btn-sm"
            onClick={() => void getDesktopApi().setCompanionMode({ mode: 'command', focus: true })}
          >
            <Message size={12} strokeWidth={1.6} aria-hidden="true" />
            <span>继续追问</span>
          </button>
        )}
        <button
          type="button"
          className="companion-btn companion-btn-ghost companion-btn-sm"
          onClick={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false })}
        >
          <X size={12} strokeWidth={1.7} aria-hidden="true" />
          <span>收起</span>
        </button>
      </footer>
    </section>
  );
}
