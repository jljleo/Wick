import { VoiceInputButton, appendVoiceTranscript } from '../components/VoiceInputButton.tsx';
import type { IslandApprovalCard } from '../../electron/island-projector.ts';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { AlertCircle, Check, ShieldCheck, X } from 'reicon-react';
import type { UserAnswer, UserRequest } from '../../storage/domain.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input, Textarea } from '../components/ui/input.tsx';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';

function RequestCard({
  request,
  submit,
  busy,
  primary,
}: {
  request: UserRequest;
  submit: (answer: UserAnswer) => void;
  busy: boolean;
  primary: boolean;
}) {
  const [text, setText] = useState('');
  const [optionId, setOptionId] = useState('');
  const [answers, setAnswers] = useState<Record<string, { optionId?: string; text?: string }>>({});
  const [validationError, setValidationError] = useState('');
  const [composing, setComposing] = useState(false);

  return (
    <div className="intervention-card space-y-3 rounded-xl border border-[var(--accent-solid)]/30 bg-[var(--bg-card)] p-4">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
          <AlertCircle size={14} aria-hidden="true" />
        </span>
        <p className="m-0 text-[14px] leading-relaxed font-medium text-[var(--text-primary)] whitespace-pre-wrap">
          {request.prompt}
        </p>
      </div>

      {request.kind === 'confirmation' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={primary ? 'primary' : 'secondary'} size="sm" disabled={busy} onClick={() => submit({ confirmed: true })}>
            <Check size={13} aria-hidden="true" />
            <span>确认</span>
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => submit({ confirmed: false })}>
            暂不确认
          </Button>
        </div>
      )}

      {request.kind === 'choice' && (
        <div className="space-y-3">
          {request.options.length > 0 && (
            <div className="intervention-options flex flex-wrap gap-2">
              {request.options.map(option => (
                <Button
                  type="button"
                  key={option.id}
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  aria-pressed={optionId === option.id}
                  className={cn(
                    optionId === option.id &&
                      'border-[var(--accent-solid)] bg-[var(--accent-soft)] text-[var(--accent-text)]',
                  )}
                  // 再点一次已选项等于撤回，避免误点后无法改回自由输入。
                  onClick={() => setOptionId(current => (current === option.id ? '' : option.id))}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          )}

          <form
            className="space-y-2.5"
            onSubmit={event => {
              event.preventDefault();
              if (composing) return;
              if (optionId) submit({ optionId });
            }}
          >
            <div className="flex justify-end">
              <Button type="submit" variant={primary ? 'primary' : 'secondary'} size="sm" disabled={busy || !optionId}>
                提交回答
              </Button>
            </div>
          </form>
        </div>
      )}

      {request.kind === 'input' && (
        <form
          className="space-y-2.5"
          onSubmit={event => {
            event.preventDefault();
            if (composing) return;
            if (text.trim()) submit({ text: text.trim() });
          }}
        >
          <Textarea
            disabled={busy}
            aria-label="补充回答"
            placeholder="输入补充说明…"
            rows={2}
            maxLength={4000}
            value={text}
            onChange={event => setText(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
          />
          <div className="flex justify-end">
            <Button type="submit" variant={primary ? 'primary' : 'secondary'} size="sm" disabled={busy || !text.trim()}>
              提交回答
            </Button>
          </div>
        </form>
      )}

      {request.kind === 'questions' && (
        <form
          className="space-y-3"
          onSubmit={event => {
            event.preventDefault();
            if (
              request.questions.some(
                question => question.required && !answers[question.id]?.optionId && !answers[question.id]?.text?.trim(),
              )
            ) {
              setValidationError('请先完成必填问题。');
              return;
            }
            const values = request.questions.flatMap(question => {
              const value = answers[question.id];
              return value?.optionId || value?.text?.trim()
                ? [
                    {
                      questionId: question.id,
                      ...(value.optionId ? { optionId: value.optionId } : {}),
                      ...(value.text?.trim() ? { text: value.text.trim() } : {}),
                    },
                  ]
                : [];
            });
            if (values.length) {
              setValidationError('');
              submit({ answers: values });
            } else {
              setValidationError('请先填写至少一项答复。');
            }
          }}
        >
          {request.questions.map(question => (
            <fieldset key={question.id} className="m-0 space-y-2">
              <legend className="px-0 text-[12px] font-medium text-[var(--text-primary)]">{question.prompt}</legend>
              {question.options.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {question.options.map(option => {
                    const selected = answers[question.id]?.optionId === option.id;
                    return (
                      <Button
                        type="button"
                        key={option.id}
                        variant="secondary"
                        size="xs"
                        disabled={busy}
                        aria-pressed={selected}
                        className={cn(
                          selected &&
                            'border-[var(--accent-solid)] bg-[var(--accent-soft)] text-[var(--accent-text)]',
                        )}
                        onClick={() => {
                          setValidationError('');
                          setAnswers(current => ({
                            ...current,
                            [question.id]: { ...current[question.id], optionId: option.id },
                          }));
                        }}
                      >
                        {option.label}
                      </Button>
                    );
                  })}
                </div>
              )}
              <Input
                disabled={busy}
                aria-label={question.prompt}
                placeholder="输入补充说明…"
                value={answers[question.id]?.text ?? ''}
                onChange={event => {
                  setValidationError('');
                  setAnswers(current => ({
                    ...current,
                    [question.id]: { ...current[question.id], text: event.target.value },
                  }));
                }}
              />
            </fieldset>
          ))}
          {validationError && (
            <p role="alert" className="m-0 text-[12px] text-[var(--status-red)]">
              {validationError}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" variant={primary ? 'primary' : 'secondary'} size="sm" disabled={busy}>
              提交回答
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function InterventionPanel({ task }: { task: TaskSummary }) {
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const agent = useAppStore(state => state.agentState);
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [approvalScopes, setApprovalScopes] = useState<Record<string, 'task' | 'persistent'>>({});
  const reviewNeeded = needsBrowserOutcomeReview(task);
  const reviewRunId = task.latestRun?.id;
  const paused = task.paused === true || task.status === 'paused';
  const pendingBlocked = reviewNeeded || Boolean(task.archivedAt) || paused;
  const respondToTaskApproval = useAppStore(state => state.respondToTaskApproval);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      await refreshWorkspace();
      await refreshTask(task.id);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!reviewNeeded && !task.pending.length) setError('');
  }, [reviewNeeded, task.pending.length]);

  if (!reviewNeeded && !task.pending.length) {
    // 没有待办时只允许错误提示停留，所以这里直接不渲染外壳。
    if (!error) return null;
  }

  return (
    <div className="shrink-0 max-h-[34vh] overflow-y-auto px-6 py-3">
      <div className="mx-auto w-full max-w-[768px]">
        <section className="interventions flex flex-col gap-3" aria-label="待处理事项">
      {paused && task.pending.length > 0 && (
        <p className="m-0 rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
          任务已暂停，继续后才能处理待办事项。
        </p>
      )}
      {error && (
        <div role="alert" className="workbench-error m-0 flex items-start justify-between gap-2 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--status-red)]">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭提示" onClick={() => setError('')}>
            <X size={12} aria-hidden="true" />
          </Button>
        </div>
      )}

      {reviewNeeded && reviewRunId && (
        <div className="intervention-card review-card space-y-2.5 rounded-xl border border-[var(--accent-solid)]/35 bg-[var(--accent-soft)]/50 p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-[var(--status-amber)]" aria-hidden="true" />
            <strong className="text-[14px] font-semibold text-[var(--status-amber)]">请先核对外部执行结果</strong>
          </div>
          <p className="m-0 text-[12px] text-[var(--status-amber)]">请查看执行记录与截图，确认结果后再继续。</p>
          <Button
            type="button"
            variant={unconfigured ? 'secondary' : 'primary'}
            size="sm"
            disabled={busy}
            onClick={() => void run(() => getDesktopApi().reviewBrowserOutcome({ taskId: task.id, runId: reviewRunId }))}
          >
            <Check size={13} aria-hidden="true" />
            <span>我已核对并确认</span>
          </Button>
        </div>
      )}

      {task.pending.map((item, index) => {
        const key = item.interventionKey;
        if (!key) return null;
        const approvalScopesOffered = item.approval?.grantScopeOptions ?? [];
        const showGrantScope = approvalScopesOffered.includes('task') && approvalScopesOffered.includes('persistent');
        const chosenScope = item.approval ? approvalScopes[key] ?? 'task' : 'task';
        const selectedGrantScope = approvalScopesOffered.includes(chosenScope) ? chosenScope : approvalScopesOffered[0];
        return (
        <div key={key}>
          {item.plan && (
            <div className="intervention-card space-y-2.5 rounded-xl border border-[var(--accent-solid)]/30 bg-[var(--bg-card)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-[14px] font-semibold text-[var(--text-primary)]">{item.plan.summary}</strong>
                <Badge variant="accent">方案 v{item.plan.revision}</Badge>
              </div>
              <p className="m-0 text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
                {item.plan.details}
              </p>
              <div className="space-y-1 text-[12px] text-[var(--text-secondary)]">
                <p className="m-0">原因：{item.plan.reason}</p>
                <p className="m-0">依据：{item.plan.basis}</p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant={!pendingBlocked && !unconfigured && index === 0 ? 'primary' : 'secondary'}
                  size="sm"
                  disabled={busy || pendingBlocked}
                  onClick={() =>
                    void run(() =>
                      getDesktopApi().respondToTaskPlan({
                        taskId: task.id,
                        sessionId: item.sessionId,
                        planId: item.plan!.planId,
                        revision: item.plan!.revision,
                        accepted: true,
                      }),
                    )
                  }
                >
                  <Check size={13} aria-hidden="true" />
                  <span>批准执行</span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy || pendingBlocked}
                  onClick={() =>
                    void run(() =>
                      getDesktopApi().respondToTaskPlan({
                        taskId: task.id,
                        sessionId: item.sessionId,
                        planId: item.plan!.planId,
                        revision: item.plan!.revision,
                        accepted: false,
                      }),
                    )
                  }
                >
                  暂不采用
                </Button>
              </div>
            </div>
          )}

          {item.approval && (
            <div className="intervention-card space-y-2 rounded-xl border border-[var(--status-red)]/30 bg-[var(--bg-card)] p-3 wrap-anywhere">
              <div className={cn('flex flex-wrap items-center justify-between gap-2',
                showGrantScope && 'sticky -top-3 bg-[var(--bg-card)] py-1')}>
                <strong className="text-[14px] font-semibold text-[var(--text-primary)]">{item.approval.actionSummary}</strong>
                <Badge variant="accent">需要批准</Badge>
              </div>
              {item.approval.detailLines?.length ? (
                <ul className={cn('m-0 flex list-none gap-y-0.5 p-0', showGrantScope ? 'flex-wrap gap-x-4' : 'flex-col')} aria-label="审批详情">
                  {item.approval.detailLines.map((line, lineIndex) => (
                    <li key={`${lineIndex}-${line}`} className="font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
                      {line}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="space-y-1 text-[12px] text-[var(--text-secondary)]">
                <p className="m-0">目标应用：{item.approval.targetApp}</p>
                {item.approval.targetElement && <p className="m-0">目标元素：{item.approval.targetElement}</p>}
                <p className="m-0">风险：{item.approval.riskReason}</p>
              </div>
              {item.approval.sandboxWarning && (
                <p role="note" className="m-0 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-[12px] leading-relaxed text-[var(--status-amber)]">
                  {item.approval.sandboxWarning}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {showGrantScope && (
                  <div className="mr-auto flex flex-wrap items-center gap-2" role="group" aria-label="授权范围">
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={busy || pendingBlocked}
                      aria-pressed={chosenScope === 'task'}
                      className={cn(chosenScope === 'task' &&
                        'border-[var(--accent-solid)] bg-[var(--accent-soft)] text-[var(--accent-text)]')}
                      onClick={() => setApprovalScopes(current => ({ ...current, [key]: 'task' }))}
                    >
                      仅本次任务
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={busy || pendingBlocked}
                      aria-pressed={chosenScope === 'persistent'}
                      className={cn(chosenScope === 'persistent' &&
                        'border-[var(--accent-solid)] bg-[var(--accent-soft)] text-[var(--accent-text)]')}
                      onClick={() => setApprovalScopes(current => ({ ...current, [key]: 'persistent' }))}
                    >
                      长期授权
                    </Button>
                  </div>
                )}
                <Button
                  type="button"
                  variant={!pendingBlocked && index === 0 ? 'primary' : 'secondary'}
                  size="sm"
                  disabled={busy || pendingBlocked}
                  onClick={() =>
                    void run(() =>
                      respondToTaskApproval({
                        taskId: task.id,
                        sessionId: item.sessionId,
                        approvalId: item.approval!.approvalId,
                        approved: true,
                        ...(selectedGrantScope ? { grantScope: selectedGrantScope } : {}),
                      }),
                    )
                  }
                >
                  <Check size={13} aria-hidden="true" />
                  <span>{selectedGrantScope === 'persistent' ? '确认长期授权' : '批准本次'}</span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy || pendingBlocked}
                  onClick={() =>
                    void run(() =>
                      respondToTaskApproval({
                        taskId: task.id,
                        sessionId: item.sessionId,
                        approvalId: item.approval!.approvalId,
                        approved: false,
                      }),
                    )
                  }
                >
                  拒绝
                </Button>
              </div>
            </div>
          )}

          {item.request && (
            <RequestCard
              request={item.request}
              busy={busy || pendingBlocked}
              primary={!pendingBlocked && !unconfigured && index === 0}
              submit={answer =>
                void run(() =>
                  getDesktopApi().respondToTaskRequest({
                    taskId: task.id,
                    sessionId: item.sessionId,
                    requestId: item.request!.requestId,
                    answer,
                  }),
                )
              }
            />
          )}
        </div>
        );
      })}
        </section>
      </div>
    </div>
  );
}

export function ExternalIntervention({ card, island = false, draft, saveDraft }: {
  draft?: string[];
  saveDraft?: Dispatch<SetStateAction<Record<string,string[]>>>;
  card: IslandApprovalCard;
  island?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [grant, setGrant] = useState<'session' | 'persistent'>();
  const [answers, setAnswers] = useState<string[]>(() => draft ?? card.questions?.map(() => '') ?? []);
  useEffect(() => {
    if (!answers.length) return;
    saveDraft?.(previous => ({ ...previous, [card.interventionKey]: answers }));
  }, [answers, card.interventionKey, saveDraft]);
  const drafts = useAppStore(state => state.voiceDrafts);
  const consume = useAppStore(state => state.consumeVoiceDraft);
  useEffect(() => {
    if (!card.questions || !drafts.length) return;
    const draft = consume(d => d.target.kind === 'codex_answer' && d.target.interventionKey === card.interventionKey);
    if (draft?.target.kind !== 'codex_answer') return;
    const index = draft.target.index;
    setAnswers(previous => previous.map((text, i) => {
      if (i !== index) return text;
      const base = card.questions?.[index]?.options?.some(o => o.label === text) ? '' : text;
      return appendVoiceTranscript(base, draft.text);
    }));
  }, [drafts, consume, card.questions, card.interventionKey]);

  function answer(index: number, value: string) {
    setAnswers(previous => previous.map((text, i) => i === index ? value : text));
  }

  async function act(decision: boolean | 'submit' | 'session' | 'persistent') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const interventionKey = card.interventionKey;
      await getDesktopApi().externalSessionsRespondApproval(decision === 'submit'
        ? { interventionKey, answers } : typeof decision === 'boolean' ? { interventionKey, approved: decision } : { interventionKey, grant:decision });
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  }

  const actions = island ? 'island-card-actions' : 'flex flex-wrap gap-2';
  const action = (label: string, click: () => void, primary = false, disabled = false) => (
    <Button type="button" size="xs" disabled={busy || disabled} variant={primary ? 'primary' : 'ghost'}
      className={island ? (primary ? 'island-button is-primary' : 'island-button') : undefined}
      onClick={click}>{label}</Button>
  );
  return (
    <div className={island ? 'space-y-2' : 'space-y-2 border-b border-[var(--border-subtle)] py-3 text-[14px]'}>
      {!island && <strong>{card.title}</strong>}
      <p className="whitespace-pre-wrap break-all">{card.summary}</p>
      {card.questions?.map((q, index) => (
        <fieldset key={q.id} disabled={busy} className="min-w-0 space-y-1">
          <legend className="break-words font-medium">{q.question}</legend>
          {q.options?.map(option => (
            <label key={option.label} className="flex items-start gap-2 py-1">
              <input type="radio" name={card.interventionKey+'-'+index}
                className={cn('mt-1', !island && 'scheme-dark [[data-theme=light]_&]:scheme-light accent-[var(--accent-text)]')}
                checked={answers[index] === option.label} onChange={() => answer(index, option.label)} />
              <span className="min-w-0 break-words">{option.label}
                {option.description && <span className="block text-[12px] opacity-80">{option.description}</span>}
              </span>
            </label>
          ))}
          {(q.isOther || !q.options?.length) && <div className="flex items-center gap-1">
            <Textarea rows={2} aria-label={q.question}
            placeholder={q.options?.length ? '其他回答' : '输入回答'}
            value={q.options?.some(o => o.label === answers[index]) ? '' : answers[index]}
            onChange={event => answer(index, event.target.value)} />
            <VoiceInputButton disabled={busy} target={{ kind:'codex_answer', interventionKey:card.interventionKey, index }} />
          </div>}
        </fieldset>
      ))}
      {grant && <p className="whitespace-pre-wrap break-all" role="status">
        {grant === 'session' ? card.sessionGrant : card.persistentGrant}
      </p>}
      <div className={actions}>
        {grant ? <>
          {action('返回', () => setGrant(undefined))}
          {action(grant === 'session' ? '确认本次会话允许' : '确认始终允许', () => void act(grant), true)}
        </> : card.external === 'input' ? action('提交回答', () => void act('submit'), true, answers.some(a => !a.trim())) :
          card.external === 'approval' ? <>
            {action('拒绝', () => void act(false))}
            {card.persistentGrant && action('始终允许…', () => setGrant('persistent'))}
            {card.sessionGrant && action('本次会话允许…', () => setGrant('session'))}
            {action('批准本次', () => void act(true), true)}
          </> :
          card.canDecline && action('拒绝本次请求', () => void act(false))}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
