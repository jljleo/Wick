import { useState } from 'react';
import { AlertCircle, Check, ShieldCheck } from 'reicon-react';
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
}: {
  request: UserRequest;
  submit: (answer: UserAnswer) => void;
  busy: boolean;
}) {
  const [text, setText] = useState('');
  const [optionId, setOptionId] = useState('');
  const [answers, setAnswers] = useState<Record<string, { optionId?: string; text?: string }>>({});
  const [validationError, setValidationError] = useState('');

  return (
    <div className="intervention-card space-y-3 rounded-xl border border-[var(--accent-solid)]/30 bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
          <AlertCircle size={14} aria-hidden="true" />
        </span>
        <p className="m-0 text-[13.5px] leading-relaxed font-medium text-[var(--text-primary)] whitespace-pre-wrap">
          {request.prompt}
        </p>
      </div>

      {request.kind === 'confirmation' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => submit({ confirmed: true })}>
            <Check size={13} aria-hidden="true" />
            <span>确认</span>
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => submit({ confirmed: false })}>
            暂不确认
          </Button>
        </div>
      )}

      {request.kind !== 'questions' && request.kind !== 'confirmation' && (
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
                  onClick={() => setOptionId(option.id)}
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
              if (optionId || text.trim()) {
                submit({
                  ...(optionId ? { optionId } : {}),
                  ...(text.trim() ? { text: text.trim() } : {}),
                });
              }
            }}
          >
            <Textarea
              disabled={busy}
              aria-label="补充回答"
              placeholder="输入补充说明…"
              rows={2}
              value={text}
              onChange={event => setText(event.target.value)}
            />
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={busy || (!optionId && !text.trim())}>
                提交回答
              </Button>
            </div>
          </form>
        </div>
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
            <fieldset key={question.id} className="m-0 space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 p-3">
              <legend className="px-1 text-[12.5px] font-medium text-[var(--text-primary)]">{question.prompt}</legend>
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
            <Button type="submit" variant="primary" size="sm" disabled={busy}>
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingBlocked = needsBrowserOutcomeReview(task) || Boolean(task.archivedAt);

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

  if (!needsBrowserOutcomeReview(task) && !task.pending.length && !error) return null;

  return (
    <div className="shrink-0 max-h-[34vh] overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-card)]/35 px-6 py-3">
      <div className="mx-auto w-full max-w-[760px]">
        <section className="interventions flex flex-col gap-3" aria-label="待处理事项">
      {error && (
        <p role="alert" className="workbench-error m-0 rounded-lg bg-[rgba(240,110,123,0.12)] px-3 py-2 text-[12.5px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      {needsBrowserOutcomeReview(task) && (
        <div className="intervention-card review-card space-y-2.5 rounded-xl border border-[var(--accent-solid)]/35 bg-[var(--accent-soft)]/50 p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-[var(--status-amber)]" aria-hidden="true" />
            <strong className="text-[13.5px] font-semibold text-[var(--status-amber)]">请先核对浏览器执行结果</strong>
          </div>
          <p className="m-0 text-[12.5px] text-[var(--text-secondary)]">请查看执行记录与截图，确认结果后再继续。</p>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => getDesktopApi().reviewBrowserOutcome({ taskId: task.id }))}
          >
            <Check size={13} aria-hidden="true" />
            <span>我已核对并确认</span>
          </Button>
        </div>
      )}

      {task.pending.map((item, index) => (
        <div key={`${item.sessionId}-${item.plan?.planId ?? item.request?.requestId ?? index}`}>
          {item.plan && (
            <div className="intervention-card space-y-2.5 rounded-xl border border-[var(--accent-solid)]/30 bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-[14px] font-semibold text-[var(--text-primary)]">{item.plan.summary}</strong>
                <Badge variant="accent">方案 v{item.plan.revision}</Badge>
              </div>
              <p className="m-0 text-[13px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
                {item.plan.details}
              </p>
              <div className="space-y-1 rounded-lg bg-[var(--bg-elevated)]/65 px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                <p className="m-0">原因：{item.plan.reason}</p>
                <p className="m-0">依据：{item.plan.basis}</p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant="primary"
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

          {item.request && (
            <RequestCard
              key={item.request.requestId}
              request={item.request}
              busy={busy || pendingBlocked}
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
      ))}
        </section>
      </div>
    </div>
  );
}
