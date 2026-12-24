import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pause, Stop } from 'reicon-react';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { PromptInput, PromptInputTextarea } from '../components/ai-elements/prompt-input.tsx';
import { acceptReplyTab, FollowUpSuggestions } from '../components/TaskReply.tsx';
import { ComposerRow } from './ComposerRow.tsx';
import { useDraftImageContext } from '../components/ImageContextBar.tsx';
import { appendVoiceTranscript } from '../components/VoiceInputButton.tsx';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { Button } from '../components/ui/button.tsx';
import { needsBrowserOutcomeReview, sameStagedImageIds, useAppStore, type ScreenInputScope } from '../store/app-store.ts';

export type ComposerDraft = { text: string };
export type PendingSubmission = {
  requestId: string;
  text: string;
  kind: 'message' | 'intervention';
  messageBaseline: number;
  stagedImageIds: string[];
  stagedFileContextIds: string[];
};

export function TaskComposer({
  suggestions,
  task,
  detail,
  draft,
  onDraftChange,
  submissions,
}: {
  suggestions?: string[];
  task: TaskSummary;
  detail: TaskDetail;
  draft: ComposerDraft;
  onDraftChange: (draft: ComposerDraft) => void;
  submissions: RefObject<Record<string, PendingSubmission | undefined>>;
}) {
  const agent = useAppStore(state => state.agentState);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const scope: ScreenInputScope = `task:${task.id}`;
  const screenContext = useDraftImageContext(scope);
  const stagedImages = screenContext?.stagedImages ?? [];
  const fileContext = useAppStore(state => state.fileContexts[scope]);
  const stagedFileContextIds = (fileContext?.items ?? []).map(item => item.id);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const imageDrop = useImagePasteDrop({ scope });
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [voiceHint, setVoiceHint] = useState('');
  const paused = task.status === 'paused';
  const needsReview = needsBrowserOutcomeReview(task);
  const blocked = Boolean(task.archivedAt) || needsReview || task.pending.length > 0;
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const limit = paused ? 4000 : 20000;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!blocked && !busy && task.status !== 'running') textareaRef.current?.focus();
  }, [task.id]);

  useEffect(() => {
    if (!voiceDrafts.some(draft => draft.target.kind === 'task' && draft.target.taskId === task.id)) return;
    const consumed = consumeVoiceDraft(draft => draft.target.kind === 'task' && draft.target.taskId === task.id);
    if (!consumed) return;
    onDraftChange({ ...draft, text: appendVoiceTranscript(draft.text, consumed.text) });
    // 语音改写草稿后，上一次提交的幂等身份必须作废，否则会用旧正文重放。
    delete submissions.current[task.id];
    setVoiceHint(consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    textareaRef.current?.focus();
  }, [consumeVoiceDraft, draft, onDraftChange, task.id, voiceDrafts]);

  const update = (next: ComposerDraft) => {
    onDraftChange(next);
    delete submissions.current[task.id];
    setNotice('');
  };

  const candidate = !busy && !blocked && !paused && task.status !== 'running' && !draft.text
    && !screenContext?.busy && !fileContext?.busy && !stagedImages.length && !stagedFileContextIds.length
    ? suggestions?.[0] ?? task.title : undefined;
  const choose = (text: string) => {
    update({ text });
    textareaRef.current?.focus();
  };

  const refresh = async () => {
    await refreshWorkspace();
    await refreshTask(task.id);
  };

  const control = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setNotice('');
    try {
      await action();
      await refresh();
    } catch (error) {
      setNotice(formatUiError(error).message);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = draft.text.trim();
    const stagedImageIds = stagedImages.map(image => image.id);
    if (busy || blocked || task.status === 'running' || screenContext?.busy || fileContext?.busy
      || (!text && !stagedImageIds.length && !stagedFileContextIds.length)) return;
    if (text.length > limit) {
      setNotice(`内容不能超过 ${limit} 字。`);
      return;
    }
    const kind: PendingSubmission['kind'] = paused ? 'intervention' : 'message';
    const pending = submissions.current[task.id]
      && sameStagedImageIds(submissions.current[task.id]!.stagedImageIds, stagedImageIds)
      && sameStagedImageIds(submissions.current[task.id]!.stagedFileContextIds, stagedFileContextIds)
      ? submissions.current[task.id]!
      : {
        requestId: crypto.randomUUID(),
        text,
        kind,
        messageBaseline: detail.messageCursor,
        stagedImageIds,
        stagedFileContextIds,
      };
    if (pending.kind !== kind) {
      setNotice('任务状态已变化，请核对上次提交后再继续。');
      return;
    }
    submissions.current[task.id] = pending;
    const clearSubmittedDraft = () => {
      if (pending.stagedFileContextIds.length) clearFileContextsForScope(scope, pending.stagedFileContextIds);
      if (submissions.current[task.id] !== pending) return;
      delete submissions.current[task.id];
      onDraftChange({ text: '' });
    };
    let committed = false;
    setBusy(true);
    setNotice('');
    try {
      const input = {
        taskId: task.id,
        text: pending.text,
        requestId: pending.requestId,
        ...(pending.stagedImageIds.length ? { stagedImageIds: pending.stagedImageIds } : {}),
        ...(pending.stagedFileContextIds.length ? { stagedFileContextIds: pending.stagedFileContextIds } : {}),
      };
      const sent = kind === 'intervention'
        ? await getDesktopApi().interveneTask(input)
        : await getDesktopApi().sendTaskMessage(input);
      trackImageSubmission(scope, {
        taskId: task.id,
        runId: sent.runId,
        imageIds: pending.stagedImageIds,
      });
      committed = true;
      clearSubmittedDraft();
      await refresh();
    } catch (error) {
      const failure = formatUiError(error);
      if (committed) {
        setNotice('消息已发送，但刷新失败，请稍后重试。');
      } else if (failure.code === 'INTERNAL_ERROR' || failure.code === null) {
        try {
          const result = await getDesktopApi().getTaskSubmission({
            taskId: task.id,
            sessionId: task.primarySessionId,
            requestId: pending.requestId,
            kind: pending.kind,
            text: pending.text,
            stagedImageIds: pending.stagedImageIds,
            ...(pending.stagedFileContextIds.length ? { stagedFileContextIds: pending.stagedFileContextIds } : {}),
            messageBaseline: pending.messageBaseline,
          });
          if (result === 'applied') {
            const appliedDetail = await getDesktopApi().getTask({ taskId: task.id });
            const appliedRun = appliedDetail.runs.find(run => run.requestId === pending.requestId);
            if (appliedRun) trackImageSubmission(scope, {
              taskId: task.id, runId: appliedRun.id, imageIds: pending.stagedImageIds,
            });
            clearSubmittedDraft();
            try {
              await refresh();
            } catch {
              setNotice('消息已发送，但刷新失败，请稍后重试。');
            }
          } else {
            setNotice(
              result === 'not-applied'
                ? '发送未生效，草稿已保留，可手动重试。'
                : '暂时无法确认发送结果，草稿已保留，请核对后手动重试。',
            );
          }
        } catch {
          setNotice('暂时无法确认发送结果，草稿已保留，请核对后手动重试。');
        }
      } else {
        setNotice(failure.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="task-composer shrink-0 bg-[var(--bg-app)] px-6 pt-2 pb-6">
      <div className="mx-auto w-full max-w-[768px]">
        {candidate && suggestions && <FollowUpSuggestions items={suggestions} onChoose={choose} />}
        <PromptInput className="rounded-[24px] px-2 py-1 shadow-none"
          onPaste={imageDrop.onPaste}
          onDragOver={imageDrop.onDragOver}
          onDrop={imageDrop.onDrop}
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          <ComposerRow scope={scope} text={draft.text} target={{ kind: 'task', taskId: task.id }}
            disabled={busy || blocked || task.status === 'running'} secondary={blocked || unconfigured} limit={limit}
            sendLabel={paused ? '发送介入指令' : '发送'}
            controls={task.status === 'running' && (
              <>
                <Button variant="secondary" size="sm" disabled={busy}
                  onClick={() => void control(() => getDesktopApi().pauseTask({ taskId: task.id }))}>
                  <Pause size={12} aria-hidden="true" />暂停
                </Button>
                <Button variant="secondary" size="sm" disabled={busy}
                  onClick={() => void control(() => getDesktopApi().cancelTask({ taskId: task.id }))}>
                  <Stop size={12} aria-hidden="true" />停止
                </Button>
              </>
            )}>
            <PromptInputTextarea
              className="min-w-0 flex-1 px-1 py-2"
              ref={textareaRef}
              aria-label="任务消息"
              aria-keyshortcuts={candidate ? 'Tab' : undefined}
              placeholder={
                blocked
                  ? ''
                  : paused
                    ? '输入介入指令…'
                    : task.status === 'running'
                      ? '任务正在执行，可暂停或停止后再输入…'
                      : `给「${task.title}」发消息…`
              }
              value={draft.text}
              disabled={busy || blocked}
              readOnly={task.status === 'running'}
              aria-readonly={task.status === 'running'}
              onChange={event => update({ ...draft, text: event.target.value })}
              onKeyDown={event => {
                acceptReplyTab(event, candidate, choose);
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!event.repeat) void send();
                }
              }}
            />
            {candidate && !suggestions?.length && (
              <button type="button" tabIndex={-1} className="size-8 shrink-0" aria-label="填入任务标题"
                title="按 Tab 填入任务标题" onClick={() => choose(candidate)}>
                <kbd className="reply-tab-key" aria-hidden="true">Tab</kbd>
              </button>
            )}
          </ComposerRow>

          {task.archivedAt ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--text-muted)]">恢复归档后可继续</p>
          ) : needsReview ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--status-amber)]">请先确认上方执行结果</p>
          ) : task.pending.length > 0 ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--status-amber)]">请先处理上方待办。</p>
          ) : paused ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--text-secondary)]">任务已暂停，可发送介入指令。</p>
          ) : null}

          {voiceHint && (
            <p role="status" className="mt-1 mb-0 text-[12px] text-[var(--text-secondary)]">{voiceHint}</p>
          )}

          {notice && (
            <p role="alert" className="workbench-error mt-1.5 mb-0 flex flex-wrap items-center gap-2 text-[12px] text-[var(--status-red)]">
              <span>{notice}</span>
            </p>
          )}
        </PromptInput>
      </div>
    </div>
  );
}
