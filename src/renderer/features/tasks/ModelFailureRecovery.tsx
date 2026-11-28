import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { modelFailureMessage } from '../../../pi/model-failure.ts';
import type { TaskSummary } from '../../../storage/workspace-contract.ts';
import { api } from '../../lib/api.ts';
import { useShell } from '../../stores/shell.ts';

const failureLabels = {
  authentication: '认证失败',
  quota: '额度或频率受限',
  network: '连接失败',
  aborted: '请求中止',
  unknown: '原因未确认',
} as const;

/**
 * Surfaces model execution failures and uncertain browser-action outcomes inline
 * with guided recovery actions (process exit, re-auth, settings, review confirmation, draft reload).
 */
export function ModelFailureRecovery({
  task,
  draftKey,
  composerId = 'message',
  browserOutcomeUnknown = false,
  browserOutcomeReviewed = false,
  onInspect,
  onReviewOutcome,
  onLoadRequest,
}: {
  task: TaskSummary;
  draftKey: string;
  composerId?: string;
  browserOutcomeUnknown?: boolean;
  browserOutcomeReviewed?: boolean;
  onInspect?: (opener: HTMLElement | null) => void;
  onReviewOutcome?: () => void | Promise<void>;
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
    <section
      className={`task-failure ${failure?.code ?? (browserOutcomeUnknown ? 'waiting' : 'unknown')}`}
      aria-label={needsReview ? '浏览器动作结果待核对' : browserOutcomeUnknown ? '浏览器结果已核对' : failure ? '模型请求失败' : '请求未正常结束'}
    >
      <div className="task-failure__heading">
        <span className={`status-tag ${needsReview ? 'waiting' : failure?.code ?? 'unknown'}`}>
          {needsReview ? '动作结果待核对' : browserOutcomeUnknown ? '浏览器结果已核对' : failure ? failureLabels[failure.code] : '请求未正常结束'}
        </span>
        <strong>{heading}</strong>
      </div>
      {browserOutcomeUnknown ? (
        <p className="task-failure__warning">
          模型响应在浏览器动作后失败，页面可能已经完成提交、删除或其他操作。先核对工作记录与截图，再决定是否继续。
          {!needsReview ? ' 已记录本次核对；仍请确认不会重复执行不可逆动作。' : null}
        </p>
      ) : null}
      <div className="task-failure__actions">
        {browserOutcomeUnknown ? (
          <button type="button" className="button" onClick={event => onInspect?.(event.currentTarget)}>查看工作记录</button>
        ) : null}
        {needsReview ? (
          <button
            type="button"
            className="button primary"
            disabled={reviewingOutcome}
            aria-busy={reviewingOutcome}
            onClick={() => void reviewOutcome()}
          >
            {reviewingOutcome ? '正在保存…' : '我已核对页面与截图'}
          </button>
        ) : null}
        {failure?.code === 'authentication' ? (
          <button
            type="button"
            className="button primary"
            disabled={recovering}
            aria-busy={recovering}
            onClick={() => void reauthenticate()}
          >
            {recovering ? '正在退出…' : '重新认证'}
          </button>
        ) : null}
        {failure?.code === 'quota' || failure?.code === 'unknown' ? (
          <button type="button" className="button" onClick={() => openSettings('providers')}>检查模型设置</button>
        ) : null}
        {failedText && !needsReview ? (
          <button type="button" className="button" onClick={loadRequest}>载入上次要求</button>
        ) : null}
      </div>
      {failure?.code === 'authentication' && hasTaskProcess ? (
        <p className="muted small">重新认证前会退出此任务的空闲 Agent 进程。</p>
      ) : null}
      <p className="inline-error" role="alert" hidden={!recoveryError}>{recoveryError}</p>
      {failure?.detail ? (
        <details className="task-failure__detail">
          <summary>技术详情</summary>
          <code>{failure.detail}</code>
        </details>
      ) : null}
    </section>
  );
}
