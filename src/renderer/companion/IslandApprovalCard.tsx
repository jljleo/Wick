import { useEffect, useRef, useState } from 'react';
import type { JSX, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { WickMark } from './WickMark.tsx';
import type { IslandGroupedQueue } from '../../electron/island-projector.ts';
import { Check, ChevronLeft, ChevronRight, ChevronUp, Layout } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { selectPendingInterventions, useAppStore } from '../store/app-store.ts';
import { ExternalIntervention } from '../workbench/InterventionPanel.tsx';
import { IslandQueueFooter } from './IslandQueue.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

export interface IslandApprovalCardProps {
  drafts?: ReturnType<typeof useApprovalDrafts>;
  onDraftDirtyChange?: (dirty: boolean) => void;
  overflowCount?: number;
  onOpenQueue?: () => void;
}

type AnswerState = Record<string, { optionId?: string; text?: string }>;

// Only answers survive a card switch. A grant scope or an approval decision is never restored.
export function useApprovalDrafts(approvals?: IslandGroupedQueue['approvals']) {
  const [externalDrafts, setExternalDrafts] = useState<Record<string, string[]>>({});
  const [answerMap, setAnswerMap] = useState<Record<string, string>>({});
  const [answersMap, setAnswersMap] = useState<Record<string, AnswerState>>({});
  useEffect(() => {
    if (!approvals) return;
    const keys = new Set(approvals.map(item => item.interventionKey));
    const prune = <T,>(current: Record<string, T>) => Object.keys(current).every(key => keys.has(key))
      ? current : Object.fromEntries(Object.entries(current).filter(([key]) => keys.has(key)));
    setExternalDrafts(prune);
    setAnswerMap(prune);
    setAnswersMap(prune);
  }, [approvals]);
  return { externalDrafts, setExternalDrafts, answerMap, setAnswerMap, answersMap, setAnswersMap };
}

const ESCAPE_HINT_MS = 1800;

// 中文输入法用 Enter 上屏时会顺带触发表单提交，这里必须拦住。
const blockComposingEnter = (event: ReactKeyboardEvent<HTMLFormElement>) => {
  if (event.key === 'Enter' && (event.nativeEvent as { isComposing?: boolean }).isComposing) event.preventDefault();
};

export function IslandApprovalCard({ drafts, onDraftDirtyChange, overflowCount = 0, onOpenQueue }: IslandApprovalCardProps): JSX.Element {
  const workspace = useAppStore(state => state.workspace);
  const companionState = useAppStore(state => state.companionState);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const respondToTaskApproval = useAppStore(state => state.respondToTaskApproval);
  const localDrafts = useApprovalDrafts(drafts ? undefined : companionState?.projection.groupedQueue.approvals);
  const { externalDrafts, setExternalDrafts, answerMap, setAnswerMap, answersMap, setAnswersMap } = drafts ?? localDrafts;
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [escapeHint, setEscapeHint] = useState(false);
  const [grantScope, setGrantScope] = useState<'task' | 'persistent'>('task');
  const escapeArmedUntil = useRef(0);
  const [busy, setBusy] = useState(false);
  const dirtyCallback = useRef(onDraftDirtyChange);
  dirtyCallback.current = onDraftDirtyChange;

  const tasks = workspace?.tasks ?? [];
  const projectedApprovals = companionState?.projection?.groupedQueue.approvals ?? [];
  const home = workspace?.home ?? null;
  const includeHome = Boolean(home && projectedApprovals.some(card => card.taskId === home.id));
  const candidateTasks = includeHome && home ? [...tasks, home] : tasks;
  const basePending = [
    ...selectPendingInterventions(tasks, companionState?.homeTaskId ?? null),
    ...(includeHome && home ? selectPendingInterventions([home], null) : []),
  ];
  const byKey = new Map(basePending.map(item => [item.interventionKey, item]));
  const allPending = projectedApprovals.length ? projectedApprovals : basePending;
  const hostFocus = companionState?.projection?.focusCard;
  const pinned = allPending.findIndex(item => item.interventionKey === focusedKey);
  const currentIndex = projectedApprovals.length && hostFocus?.kind === 'approval'
    ? allPending.findIndex(item => item.interventionKey === hostFocus.interventionKey) : Math.max(0, pinned);
  const move = (direction: number) => {
    const next = allPending[(currentIndex + direction + allPending.length) % allPending.length];
    if (!next) return;
    if (!projectedApprovals.length) return setFocusedKey(next.interventionKey);
    void getDesktopApi().setCompanionSurface({ action: 'show_item', kind: 'approval', key: next.interventionKey })
      .catch(caught => setError(formatUiError(caught).message));
  };
  const card = allPending[currentIndex];
  const external = card && 'external' in card && card.external ? card : undefined;
  const activeKey = card?.interventionKey ?? null;
  // Projection and workspace are delivered separately. Wait for the exact detail before enabling actions.
  const detail = card && byKey.get(card.interventionKey);
  const pending = detail && detail.taskId === card?.taskId ? detail : undefined;
  const task = candidateTasks.find(item => item.id === pending?.taskId);
  const reviewRunId = task?.latestRun?.id;
  const request = pending?.kind === 'input'
    ? task?.pending.find(item => item.interventionKey === activeKey)?.request
    : undefined;
  const requestKey = pending?.kind === 'input' ? pending.interventionKey : '';
  const answer = requestKey ? answerMap[requestKey] ?? '' : '';
  const answers = requestKey ? answersMap[requestKey] ?? {} : {};
  const draftsDirty = Boolean(activeKey && externalDrafts[activeKey]?.some(value => value.trim()))
    || Boolean(answer.trim())
    || Object.values(answers).some(value => Boolean(value.optionId || value.text?.trim()));
  const pendingKey = activeKey ?? '';

  // Anti-hijack: lock focus onto the currently displayed card so newly arriving approvals never swap under the cursor.
  useEffect(() => {
    if (activeKey !== focusedKey) setFocusedKey(activeKey);
  }, [activeKey, focusedKey]);
  const grantScopes = pending?.kind === 'approval' ? pending.grantScopeOptions ?? [] : [];
  const showGrantScope = grantScopes.includes('task') && grantScopes.includes('persistent');
  const selectedGrantScope = grantScopes.includes(grantScope) ? grantScope : grantScopes[0];

  useEffect(() => {
    dirtyCallback.current?.(draftsDirty);
    return () => dirtyCallback.current?.(false);
  }, [draftsDirty]);

  useEffect(() => {
    setError('');
  }, [pendingKey]);

  // Every Folder Grant card starts from the task-only scope; never inherit a previous card's choice.
  useEffect(() => {
    setGrantScope('task');
  }, [pendingKey]);

  useEffect(() => {
    if (!escapeHint) return;
    if (!draftsDirty) { setEscapeHint(false); return; }
    const timer = setTimeout(() => setEscapeHint(false), ESCAPE_HINT_MS);
    return () => clearTimeout(timer);
  }, [escapeHint, draftsDirty]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      if (draftsDirty && Date.now() > escapeArmedUntil.current) {
        // Escape must never be silently dead while a draft exists.
        event.preventDefault();
        escapeArmedUntil.current = Date.now() + ESCAPE_HINT_MS;
        setEscapeHint(true);
        return;
      }
      event.preventDefault();
      void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftsDirty]);

  const setAnswer = (value: string) => {
    if (!requestKey) return;
    setAnswerMap(current => ({ ...current, [requestKey]: value }));
  };
  const setAnswers = (updater: (current: AnswerState) => AnswerState) => {
    if (!requestKey) return;
    setAnswersMap(current => ({ ...current, [requestKey]: updater(current[requestKey] ?? {}) }));
  };

  const perform = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    const submittedKey = requestKey;
    setBusy(true);
    setError('');
    try {
      await operation();
      await refreshWorkspace();
      if (task) await refreshTask(task.id);
      if (submittedKey) {
        setAnswerMap(current => {
          const next = { ...current };
          delete next[submittedKey];
          return next;
        });
        setAnswersMap(current => {
          const next = { ...current };
          delete next[submittedKey];
          return next;
        });
      }
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const openWorkbench = () => {
    void getDesktopApi().openMainWindow({ view: 'workbench', ...(task ? { taskId: task.id } : {}) }).catch(() => {});
  };

  const submitQuestions = () => {
    if (!request || request.kind !== 'questions' || !pending) return;
    if (request.questions.some(question => question.required && !answers[question.id]?.optionId && !answers[question.id]?.text?.trim())) {
      setError('请先完成必填问题。');
      return;
    }
    const values = request.questions.flatMap(question => {
      const value = answers[question.id];
      if (!value?.optionId && !value?.text?.trim()) return [];
      return [{
        questionId: question.id,
        ...(value.optionId ? { optionId: value.optionId } : {}),
        ...(value.text?.trim() ? { text: value.text.trim() } : {}),
      }];
    });
    if (!values.length) {
      setError('请先填写至少一项答复。');
      return;
    }
    void perform(() => getDesktopApi().respondToTaskRequest({
      taskId: pending.taskId,
      sessionId: pending.sessionId,
      requestId: request.requestId,
      answer: { answers: values },
    }));
  };

  return (
    <section className="island-card island-approval-card" data-testid="island-approval-card" aria-label="待处理事项">
      <header className="island-card-header">
        <div className="island-card-heading">
          <WickMark mood="waiting" />
          <strong className="island-card-title" title={external?.title ?? pending?.taskTitle}>{external?.title ?? pending?.taskTitle ?? '待处理'}</strong>
          {pending && allPending.length === 1 && <span className="island-card-status">等你处理</span>}
        </div>
        <div className="island-queue-nav">
          {allPending.length > 1 && (
            <div className="island-queue-nav" aria-label="待处理队列切换">
              <button
                type="button"
                className="island-queue-button"
                aria-label="上一条待处理"
                onClick={() => move(-1)}
              >
                <ChevronLeft size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <span className="island-queue-count">{currentIndex + 1} / {allPending.length}</span>
              <button
                type="button"
                className="island-queue-button"
                aria-label="下一条待处理"
                onClick={() => move(1)}
              >
                <ChevronRight size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          )}
          <button type="button" className="island-queue-button" aria-label="在工作台展开" title="在工作台展开" onClick={openWorkbench}>
            <Layout size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="island-queue-button"
            aria-label="收起"
            title="收起"
            onClick={() => void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {})}
          >
            <ChevronUp size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="island-card-body">
        {external ? <ExternalIntervention key={external.interventionKey} card={external} island
          draft={externalDrafts[external.interventionKey]} saveDraft={setExternalDrafts} /> :
          <p className="island-card-summary">{pending?.summary ?? (card ? '正在同步待处理事项…' : '当前没有待处理事项。')}</p>}

        {pending?.kind === 'plan' && pending.planId && pending.revision !== undefined && (
          <div className="island-card-actions">
            <button
              type="button"
              className="island-button"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskPlan({
                taskId: pending.taskId,
                sessionId: pending.sessionId,
                planId: pending.planId!,
                revision: pending.revision!,
                accepted: false,
              }))}
            >
              暂不采用
            </button>
            <button
              type="button"
              className="island-button is-primary"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().respondToTaskPlan({
                taskId: pending.taskId,
                sessionId: pending.sessionId,
                planId: pending.planId!,
                revision: pending.revision!,
                accepted: true,
              }))}
            >
              <Check size={12} strokeWidth={1.8} aria-hidden="true" />
              <span>接受方案</span>
            </button>
          </div>
        )}

        {pending?.kind === 'approval' && pending.approvalId && (
          <div className="island-approval-details">
            {pending.detailLines?.length ? (
              <ul className="island-approval-lines" aria-label="审批详情">
                {pending.detailLines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
              </ul>
            ) : null}
            <p className="island-card-detail">目标应用：{pending.targetApp}</p>
            {pending.targetElement && <p className="island-card-detail">目标元素：{pending.targetElement}</p>}
            <p className="island-card-detail">风险：{pending.riskReason}</p>
            {pending.sandboxWarning && (
              <p className="island-approval-warning" role="note">{pending.sandboxWarning}</p>
            )}
            {showGrantScope && (
              <div className="island-scope-choice" role="group" aria-label="授权范围">
                <button
                  type="button"
                  className="island-button is-compact"
                  aria-pressed={grantScope === 'task'}
                  disabled={busy}
                  onClick={() => setGrantScope('task')}
                >
                  仅本次任务
                </button>
                <button
                  type="button"
                  className="island-button is-compact"
                  aria-pressed={grantScope === 'persistent'}
                  disabled={busy}
                  onClick={() => setGrantScope('persistent')}
                >
                  长期授权
                </button>
              </div>
            )}
            <div className="island-card-actions">
              <button
                type="button"
                className="island-button"
                disabled={busy}
                onClick={() => void perform(() => respondToTaskApproval({
                  taskId: pending.taskId,
                  sessionId: pending.sessionId,
                  approvalId: pending.approvalId!,
                  approved: false,
                }))}
              >
                拒绝
              </button>
              <button
                type="button"
                className="island-button is-primary"
                disabled={busy}
                onClick={() => void perform(() => respondToTaskApproval({
                  taskId: pending.taskId,
                  sessionId: pending.sessionId,
                  approvalId: pending.approvalId!,
                  approved: true,
                  ...(selectedGrantScope ? { grantScope: selectedGrantScope } : {}),
                }))}
              >
                <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                <span>{selectedGrantScope === 'persistent' ? '确认长期授权' : '批准本次'}</span>
              </button>
            </div>
          </div>
        )}

        {pending?.kind === 'needs_review' && reviewRunId && (
          <div className="island-card-actions">
            <button
              type="button"
              className="island-button is-primary"
              disabled={busy}
              onClick={() => void perform(() => getDesktopApi().reviewBrowserOutcome({ taskId: pending.taskId, runId: reviewRunId }))}
            >
              <Check size={12} strokeWidth={1.8} aria-hidden="true" />
              <span>确认结果</span>
            </button>
          </div>
        )}

        {request && pending && (
          <div className="island-approval-form">
            {request.kind === 'confirmation' && (
              <div className="island-card-actions">
                <button
                  type="button"
                  className="island-button"
                  disabled={busy}
                  onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({
                    taskId: pending.taskId,
                    sessionId: pending.sessionId,
                    requestId: request.requestId,
                    answer: { confirmed: false },
                  }))}
                >
                  拒绝
                </button>
                <button
                  type="button"
                  className="island-button is-primary"
                  disabled={busy}
                  onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({
                    taskId: pending.taskId,
                    sessionId: pending.sessionId,
                    requestId: request.requestId,
                    answer: { confirmed: true },
                  }))}
                >
                  确认
                </button>
              </div>
            )}

            {request.kind !== 'questions' && request.options.map(option => (
              <button
                type="button"
                className="island-button"
                key={option.id}
                disabled={busy}
                onClick={() => void perform(() => getDesktopApi().respondToTaskRequest({
                  taskId: pending.taskId,
                  sessionId: pending.sessionId,
                  requestId: request.requestId,
                  answer: { optionId: option.id },
                }))}
              >
                {option.label}
              </button>
            ))}

            {request.kind === 'input' && (
              <form
                className="island-inline-form"
                onSubmit={event => {
                  event.preventDefault();
                  if (answer.trim()) {
                    void perform(() => getDesktopApi().respondToTaskRequest({
                      taskId: pending.taskId,
                      sessionId: pending.sessionId,
                      requestId: request.requestId,
                      answer: { text: answer.trim() },
                    }));
                  }
                }}
              >
                <input
                  className="island-input"
                  aria-label="快速回复"
                  value={answer}
                  onChange={event => setAnswer(event.target.value)}
                />
                <button type="submit" className="island-button is-primary" disabled={busy || !answer.trim()}>
                  回复
                </button>
              </form>
            )}

            {request.kind === 'questions' && (
              <form
                className="island-questions"
                onKeyDown={blockComposingEnter}
                onSubmit={event => {
                  event.preventDefault();
                  submitQuestions();
                }}
              >
                {request.questions.map(question => (
                  <fieldset key={question.id} className="island-question">
                    <legend>{question.prompt}</legend>
                    {question.options.length > 0 && (
                      <div className="island-question-options">
                        {question.options.map(option => (
                          <button
                            type="button"
                            className="island-button is-compact"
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
                    )}
                    <input
                      className="island-input"
                      aria-label={question.prompt}
                      placeholder={question.placeholder}
                      value={answers[question.id]?.text ?? ''}
                      onChange={event => {
                        setError('');
                        setAnswers(current => ({ ...current, [question.id]: { ...current[question.id], text: event.target.value } }));
                      }}
                    />
                  </fieldset>
                ))}
                <div className="island-card-actions">
                  <button type="submit" className="island-button is-primary" disabled={busy}>回复</button>
                  {request.questions.length >= 2 && (
                    <button type="button" className="island-button" onClick={openWorkbench}>
                      在工作台完整填写
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        )}

        {error && <p role="alert" className="island-card-error">{error}</p>}
        {escapeHint && <p role="status" className="island-quicklook-fallback-note">再按一次 Esc 放弃草稿并收起</p>}
      </div>

      {overflowCount > 0 && onOpenQueue && <IslandQueueFooter count={overflowCount} onOpen={onOpenQueue} />}
    </section>
  );
}
