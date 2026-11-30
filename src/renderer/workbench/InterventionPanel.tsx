import { useState } from 'react';
import type { UserAnswer, UserRequest } from '../../storage/domain.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';

function RequestCard({ request, submit, busy }: { request: UserRequest; submit: (answer: UserAnswer) => void; busy: boolean }) {
  const [text, setText] = useState('');
  const [optionId, setOptionId] = useState('');
  const [answers, setAnswers] = useState<Record<string, { optionId?: string; text?: string }>>({});
  return <div className="intervention-card"><p>{request.prompt}</p>
    {request.kind === 'confirmation' && <><button type="button" disabled={busy} onClick={() => submit({ confirmed: true })}>确认</button><button type="button" disabled={busy} onClick={() => submit({ confirmed: false })}>暂不确认</button></>}
    {request.kind !== 'questions' && <>
      <div className="intervention-options">{request.options.map(option => <button type="button" key={option.id} disabled={busy} aria-pressed={optionId === option.id} onClick={() => setOptionId(option.id)}>{option.label}</button>)}</div>
      {request.kind !== 'confirmation' && <form onSubmit={event => { event.preventDefault(); if (optionId || text.trim()) submit({ ...(optionId ? { optionId } : {}), ...(text.trim() ? { text: text.trim() } : {}) }); }}>
        <textarea disabled={busy} aria-label="补充回答" value={text} onChange={event => setText(event.target.value)} /><button type="submit" disabled={busy || (!optionId && !text.trim())}>提交回答</button>
      </form>}
    </>}
    {request.kind === 'questions' && <form onSubmit={event => {
      event.preventDefault();
      if (request.questions.some(question => question.required && !answers[question.id]?.optionId && !answers[question.id]?.text?.trim())) return;
      const values = request.questions.flatMap(question => {
        const value = answers[question.id];
        return value?.optionId || value?.text?.trim() ? [{ questionId: question.id, ...(value.optionId ? { optionId: value.optionId } : {}), ...(value.text?.trim() ? { text: value.text.trim() } : {}) }] : [];
      });
      if (values.length) submit({ answers: values });
    }}>{request.questions.map(question => <fieldset key={question.id}><legend>{question.prompt}</legend>
      {question.options.map(option => <button type="button" key={option.id} disabled={busy} aria-pressed={answers[question.id]?.optionId === option.id} onClick={() => setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], optionId: option.id } }))}>{option.label}</button>)}
      <input disabled={busy} aria-label={question.prompt} value={answers[question.id]?.text ?? ''} onChange={event => setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], text: event.target.value } }))} />
    </fieldset>)}<button type="submit" disabled={busy}>提交回答</button></form>}
  </div>;
}

export function InterventionPanel({ task }: { task: TaskSummary }) {
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingBlocked = needsBrowserOutcomeReview(task) || Boolean(task.archivedAt);
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); await refreshWorkspace(); await refreshTask(task.id); }
    catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };
  return <section className="interventions" aria-label="待处理事项">
    {error && <p role="alert" className="workbench-error">{error}</p>}
    {needsBrowserOutcomeReview(task) && <div className="intervention-card review-card"><strong>请先核对浏览器执行结果</strong><p>请查看执行记录与截图，确认结果后再继续。</p>
      <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().reviewBrowserOutcome({ taskId: task.id }))}>我已核对并确认</button></div>}
    {task.pending.map((item, index) => <div key={`${item.sessionId}-${item.plan?.planId ?? item.request?.requestId ?? index}`}>
      {item.plan && <div className="intervention-card"><strong>{item.plan.summary}</strong><span>方案 v{item.plan.revision}</span><p>{item.plan.details}</p><p>原因：{item.plan.reason}</p><p>依据：{item.plan.basis}</p>
        <button type="button" disabled={busy || pendingBlocked} onClick={() => void run(() => getDesktopApi().respondToTaskPlan({ taskId: task.id, sessionId: item.sessionId, planId: item.plan!.planId, revision: item.plan!.revision, accepted: true }))}>批准执行</button>
        <button type="button" disabled={busy || pendingBlocked} onClick={() => void run(() => getDesktopApi().respondToTaskPlan({ taskId: task.id, sessionId: item.sessionId, planId: item.plan!.planId, revision: item.plan!.revision, accepted: false }))}>暂不采用</button>
      </div>}
      {item.request && <RequestCard key={item.request.requestId} request={item.request} busy={busy || pendingBlocked} submit={answer => void run(() => getDesktopApi().respondToTaskRequest({ taskId: task.id, sessionId: item.sessionId, requestId: item.request!.requestId, answer }))} />}
    </div>)}
  </section>;
}
