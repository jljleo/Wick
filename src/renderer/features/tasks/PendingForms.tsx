import { useRef, useState } from 'react';
import type { UserAnswer, UserRequest } from '../../../storage/domain.ts';
import type { PendingAction, TaskSummary } from '../../../storage/workspace-contract.ts';
import { Textarea } from '../../components/ui/textarea.tsx';
import { EmptyNote } from '../../components/ui.tsx';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { api } from '../../lib/api.ts';
import { useShell } from '../../stores/shell.ts';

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

function answerValue(request: UserRequest, answers: Array<{ questionId: string; optionId?: string; text?: string }>): UserAnswer {
  if (request.kind === 'confirmation') return { confirmed: false };
  if (request.kind === 'questions') {
    return {
      answers: answers
        .filter(answer => answer.optionId || answer.text?.trim())
        .map(answer => answer.optionId
          ? { questionId: answer.questionId, optionId: answer.optionId }
          : { questionId: answer.questionId, text: answer.text!.trim() }),
    };
  }
  const first = answers[0];
  return first?.optionId ? { optionId: first.optionId } : { text: first?.text?.trim() ?? '' };
}

function hasAnswer(request: UserRequest | null | undefined, answers: Array<{ questionId: string; optionId?: string; text?: string }>) {
  return !!request && request.kind !== 'confirmation' && answers.some(answer => answer.optionId || answer.text?.trim());
}

function AnswerField({ request, formKey, disabled = false }: { request: UserRequest; formKey: string; disabled?: boolean }) {
  const answers = useShell(state => state.answers[formKey]) ?? [];
  const setAnswers = useShell(state => state.setAnswers);
  const groups: AnswerGroup[] = request.kind === 'questions'
    ? request.questions.map(question => ({
        id: question.id,
        prompt: question.prompt,
        description: question.description,
        required: question.required,
        placeholder: question.placeholder,
        options: question.options,
      }))
    : request.kind === 'choice'
      ? [{ id: '', prompt: '', required: false, options: request.options, placeholder: request.prompt }]
      : request.kind === 'input'
        ? [{ id: '', prompt: '', required: false, options: [], placeholder: undefined }]
        : [];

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
                  <input
                    type="radio"
                    name={`${formKey}-${group.id}`}
                    value={option.id}
                    disabled={disabled}
                    checked={current?.optionId === option.id}
                    onChange={() => {
                      if (disabled) return;
                      setAnswers(
                        formKey,
                        answers.some(answer => answer.questionId === group.id)
                          ? answers.map(answer => answer.questionId === group.id ? { questionId: group.id, optionId: option.id } : answer)
                          : [...answers, { questionId: group.id, optionId: option.id }],
                      );
                    }}
                  />
                  <span className="request-option-number" aria-hidden="true">{optionIndex + 1}</span>
                  <span>
                    {option.label}
                    {option.recommended ? ' 推荐' : ''}
                    {option.description ? <small>{option.description}</small> : null}
                  </span>
                </label>
              ))}
              <Textarea
                rows={1}
                maxLength={4000}
                readOnly={disabled}
                aria-label={group.options.length ? '自行填写答案' : '你的回答'}
                placeholder={group.options.length ? '或自行填写答案' : group.placeholder ?? '填写你的回答，也可以说明尚未确定'}
                value={current?.text ?? ''}
                onChange={event => {
                  if (disabled) return;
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

/**
 * Renders structured human-in-the-loop forms for `request_user_input` and `submit_plan`
 * directly inside the workspace without opening a modal task dialog.
 */
export function PendingForms({
  task,
  taskId,
  blocked = false,
  onDone,
  onLater,
}: {
  task: TaskSummary;
  taskId: string;
  blocked?: boolean;
  onDone: () => Promise<void>;
  onLater?: () => void;
}) {
  const confirmExecution = useConfirmExecution();
  const setAnswers = useShell(state => state.setAnswers);
  const allAnswers = useShell(state => state.answers);
  const [sending, setSending] = useState<{ key: string; action: 'submit' | 'accept' | 'reject' } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submittingKeysRef = useRef<Set<string>>(new Set());

  async function respond(item: PendingAction, accepted?: boolean) {
    const key = pendingKey(taskId, item);
    if (blocked || submittingKeysRef.current.size > 0) return;
    if (item.request && item.request.kind !== 'confirmation' && !hasAnswer(item.request, useShell.getState().answers[key] ?? [])) return;
    const action = item.plan || item.request?.kind === 'confirmation'
      ? (accepted ? 'accept' : 'reject')
      : 'submit';
    submittingKeysRef.current.add(key);
    setSending({ key, action });
    setErrors(current => ({ ...current, [key]: '' }));
    try {
      if (!await confirmExecution()) return;
      if (item.plan) {
        await api.respondToTaskPlan({
          taskId,
          sessionId: item.sessionId,
          planId: item.plan.planId,
          revision: item.plan.revision,
          accepted: !!accepted,
        });
      } else if (item.request) {
        const answers = useShell.getState().answers[key] ?? [];
        const answer = item.request.kind === 'confirmation' ? { confirmed: !!accepted } : answerValue(item.request, answers);
        await api.respondToTaskRequest({
          taskId,
          sessionId: item.sessionId,
          requestId: item.request.requestId,
          answer,
        });
        setAnswers(key, []);
      }
      await onDone();
    } catch (cause) {
      setErrors(current => ({ ...current, [key]: cause instanceof Error ? cause.message : '提交失败。' }));
    } finally {
      submittingKeysRef.current.delete(key);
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
        const isSending = sending?.key === key;
        const anySending = sending !== null;
        const canSubmit = !blocked && !anySending && hasAnswer(request, answers);
        const rejecting = isSending && sending?.action === 'reject';
        const accepting = isSending && sending?.action === 'accept';
        return (
          <form
            className="pending-form"
            tabIndex={-1}
            key={key}
            aria-busy={isSending}
            onSubmit={event => {
              event.preventDefault();
              if (!item.plan && request?.kind !== 'confirmation') void respond(item);
            }}
          >
            <div className="pending-heading">
              <div className="pending-source">{item.agentName}</div>
              <span className="pending-kind">
                {item.plan ? '方案确认' : request?.kind === 'confirmation' ? '确认' : request?.kind === 'choice' || request?.kind === 'questions' ? '选择' : '补充信息'}
              </span>
            </div>
            {request ? (
              <>
                <p className="request-prompt text-block">{request.prompt}</p>
                {request.kind !== 'confirmation' ? <AnswerField request={request} formKey={key} disabled={anySending} /> : null}
                {request.kind === 'questions' ? <p className="muted small">可以先回答一部分，或说明尚未确定。</p> : null}
              </>
            ) : item.plan ? (
              <>
                <h4>{item.plan.summary}</h4>
                <div className="text-block">{item.plan.details}</div>
                <p className="muted small">调整原因：{item.plan.reason} · 版本 {item.plan.revision}</p>
              </>
            ) : null}
            {blocked ? <p className="muted small">浏览器动作结果待核对；先查看工作记录与截图，确认后才能提交。</p> : null}
            <p className="pending-error inline-error" role="alert" hidden={!errors[key]}>{errors[key]}</p>
            <div className="dialog-actions">
              {onLater ? <button type="button" className="button" onClick={onLater}>稍后处理</button> : null}
              {item.plan ? (
                <>
                  <button type="button" className="button" disabled={blocked || anySending} aria-busy={rejecting} onClick={() => void respond(item, false)}>{rejecting ? '提交中…' : '拒绝方案'}</button>
                  <button type="button" className="button primary" disabled={blocked || anySending} aria-busy={accepting} onClick={() => void respond(item, true)}>{accepting ? '提交中…' : '确认方案'}</button>
                </>
              ) : request?.kind === 'confirmation' ? (
                <>
                  <button type="button" className="button" disabled={blocked || anySending} aria-busy={rejecting} onClick={() => void respond(item, false)}>{rejecting ? '提交中…' : '拒绝'}</button>
                  <button type="button" className="button primary" disabled={blocked || anySending} aria-busy={accepting} onClick={() => void respond(item, true)}>{accepting ? '提交中…' : '确认'}</button>
                </>
              ) : (
                <button className="button primary" type="submit" data-answer-submit disabled={!canSubmit} aria-busy={isSending}>{isSending ? '提交中…' : '提交回答'}</button>
              )}
            </div>
          </form>
        );
      })}
    </>
  );
}
