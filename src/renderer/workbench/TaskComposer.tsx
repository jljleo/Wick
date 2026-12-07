import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pause, Stop } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { BrowserContextChip, BrowserContextPicker, ComposerCharacterCount, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { appendVoiceTranscript, VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { ImageContextBar, imageFilesFromDataTransfer } from '../components/ImageContextBar.tsx';
import { Button } from '../components/ui/button.tsx';
import { modelSupportsImage, needsBrowserOutcomeReview, sameStagedImageIds, useAppStore, type ScreenInputScope } from '../store/app-store.ts';

export type ComposerDraft = { text: string; target?: BrowserTarget };
export type PendingSubmission = {
  requestId: string;
  text: string;
  kind: 'message' | 'intervention';
  messageBaseline: number;
  stagedImageIds: string[];
  target?: BrowserTarget;
};

export function TaskComposer({
  task,
  detail,
  onSelectTask,
  draft,
  onDraftChange,
  submissions,
}: {
  task: TaskSummary;
  detail: TaskDetail;
  onSelectTask: (id: string | null) => void;
  draft: ComposerDraft;
  onDraftChange: (draft: ComposerDraft) => void;
  submissions: RefObject<Record<string, PendingSubmission | undefined>>;
}) {
  const tree = useAppStore(state => state.browserTree);
  const agent = useAppStore(state => state.agentState);
  const tasks = useAppStore(state => state.workspace?.tasks ?? []);
  const homeTaskId = useAppStore(state => state.companionState?.homeTaskId ?? null);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const scope: ScreenInputScope = `task:${task.id}`;
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const stagedImages = screenContext?.stagedImages ?? [];
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [voiceHint, setVoiceHint] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const paused = task.status === 'paused';
  const needsReview = needsBrowserOutcomeReview(task);
  const blocked = Boolean(task.archivedAt) || needsReview || task.pending.length > 0;
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const limit = paused ? 4000 : 20000;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const choices =
    tree?.browsers.flatMap(browser =>
      browser.tabs.map(tab => ({
        target: { browserId: browser.browserId, tabId: tab.tabId },
        label: `${browser.browserName} · ${tab.title || tab.url}`,
      })),
    ) ?? [];
  const targetExists = draft.target
    ? choices.some(item => item.target.browserId === draft.target!.browserId && item.target.tabId === draft.target!.tabId)
    : false;
  const staleTarget = Boolean(draft.target && tree && !targetExists);
  const targetLabel = choices.find(item => item.target.browserId === draft.target?.browserId && item.target.tabId === draft.target.tabId)?.label ?? '已选网页';
  const participant = task.participants.find(item => item.sessionId === task.primarySessionId);
  const model = participant?.model.provider && participant.model.model ? participant.model : agent?.settings.agent;
  const supportsImage = modelSupportsImage(agent, model);
  const busyTask = busyTaskId ? tasks.find(item => item.id === busyTaskId) : undefined;

  useEffect(() => {
    if (!blocked && !busy && task.status !== 'running') textareaRef.current?.focus();
  }, [task.id]);

  useEffect(() => {
    if (!voiceDrafts.some(draft => draft.target.kind === 'task' && draft.target.taskId === task.id)) return;
    const consumed = consumeVoiceDraft(draft => draft.target.kind === 'task' && draft.target.taskId === task.id);
    if (!consumed) return;
    onDraftChange({ ...draft, text: appendVoiceTranscript(draft.text, consumed.text) });
    setVoiceHint(consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    textareaRef.current?.focus();
  }, [consumeVoiceDraft, draft, onDraftChange, task.id, voiceDrafts]);

  const update = (next: ComposerDraft) => {
    onDraftChange(next);
    delete submissions.current[task.id];
    setNotice('');
    setBusyTaskId(null);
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
    if (busy || blocked || task.status === 'running' || (!text && !stagedImageIds.length)) return;
    if (stagedImageIds.length && !supportsImage) {
      setNotice('当前模型不支持图片输入，请先切换支持视觉的模型。');
      return;
    }
    if (staleTarget) {
      setNotice('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    if (text.length > limit) {
      setNotice(`内容不能超过 ${limit} 字。`);
      return;
    }
    const kind: PendingSubmission['kind'] = paused ? 'intervention' : 'message';
    const pending = submissions.current[task.id] && sameStagedImageIds(submissions.current[task.id]!.stagedImageIds, stagedImageIds)
      ? submissions.current[task.id]!
      : {
        requestId: crypto.randomUUID(),
        text,
        kind,
        messageBaseline: detail.messageCursor,
        stagedImageIds,
        ...(draft.target ? { target: draft.target } : {}),
      };
    if (pending.kind !== kind) {
      setNotice('任务状态已变化，请核对上次提交后再继续。');
      return;
    }
    submissions.current[task.id] = pending;
    let committed = false;
    setBusy(true);
    setNotice('');
    setBusyTaskId(null);
    try {
      const input = {
        taskId: task.id,
        text: pending.text,
        requestId: pending.requestId,
        ...(pending.target ? { target: pending.target } : {}),
        ...(pending.stagedImageIds.length ? { stagedImageIds: pending.stagedImageIds } : {}),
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
      onDraftChange({ text: '' });
      delete submissions.current[task.id];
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
            messageBaseline: pending.messageBaseline,
          });
          if (result === 'applied') {
            const appliedDetail = await getDesktopApi().getTask({ taskId: task.id });
            const appliedRun = appliedDetail.runs.find(run => run.requestId === pending.requestId);
            if (appliedRun) trackImageSubmission(scope, {
              taskId: task.id, runId: appliedRun.id, imageIds: pending.stagedImageIds,
            });
            onDraftChange({ text: '' });
            delete submissions.current[task.id];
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
      } else if (failure.code === 'GOALLEAD_409') {
        const active = tasks.find(
          item => item.id !== task.id && item.id !== homeTaskId && (item.status === 'running' || item.status === 'waiting'),
        );
        setBusyTaskId(active?.id ?? null);
        setNotice(active ? `“${active.title}”正在执行，请稍后重试。` : failure.message);
      } else {
        setNotice(failure.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="task-composer shrink-0 bg-[var(--bg-app)] px-6 pt-1 pb-3.5">
      <div className="mx-auto w-full max-w-[768px]">
        <PromptInput
          onPaste={event => {
            const hasFiles = event.clipboardData.files.length > 0
              || Array.from(event.clipboardData.items).some(item => item.kind === 'file');
            if (!hasFiles) return;
            event.preventDefault();
            void imageFilesFromDataTransfer(event.clipboardData).then(files => {
              if (files.length) void stageImageFiles(scope, files, 'paste');
            });
          }}
          onDragOver={event => {
            if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
          }}
          onDrop={event => {
            event.preventDefault();
            void imageFilesFromDataTransfer(event.dataTransfer).then(files => {
              if (files.length) void stageImageFiles(scope, files, 'drop');
            });
          }}
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          <div className="composer-context mb-2 flex flex-wrap items-center gap-2">
            <ImageContextBar
              scope={scope}
              disabled={busy || blocked}
              supportsImage={supportsImage}
              onOpenModelSettings={() => void getDesktopApi().openMainWindow({
                view: 'settings', settingsSection: 'model-usage', taskId: task.id,
              })}
            />
            {draft.target && (
              <BrowserContextChip
                label={targetLabel}
                stale={staleTarget}
                onRemove={() => update({ ...draft, target: undefined })}
                onFocus={targetExists ? () => void control(() => getDesktopApi().focusBrowserTab(draft.target!)) : undefined}
              />
            )}
          </div>

          <PromptInputTextarea
            ref={textareaRef}
            aria-label="任务消息"
            placeholder={
              blocked
                ? ''
                : paused
                  ? '输入介入指令…'
                  : task.status === 'running'
                    ? '任务正在执行，可暂停或停止后再输入…'
                    : '告诉 WALLA 你想做什么…'
            }
            value={draft.text}
            disabled={busy || blocked}
            readOnly={task.status === 'running'}
            aria-readonly={task.status === 'running'}
            onChange={event => update({ ...draft, text: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />

          {task.archivedAt ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--text-muted)]">恢复归档后可继续</p>
          ) : needsReview ? (
            <p className="mt-1 mb-0 text-[12px] text-[var(--status-amber)]">请先确认上方浏览器结果</p>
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
              {busyTaskId && (
                <Button type="button" variant="secondary" size="xs" onClick={() => onSelectTask(busyTaskId)}>
                  查看正在执行的任务
                </Button>
              )}
              {busyTask?.status === 'running' && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  disabled={busy}
                  onClick={() =>
                    void control(async () => {
                      await getDesktopApi().cancelTask({ taskId: busyTask.id });
                      await refreshWorkspace();
                    })
                  }
                >
                  停止当前任务
                </Button>
              )}
            </p>
          )}

          <PromptInputToolbar className="composer-actions">
            <BrowserContextPicker
              choices={choices}
              value={draft.target}
              disabled={busy || blocked}
              onChange={target => update({ ...draft, target })}
            />
            <div className="flex min-w-0 items-center gap-2">
              <ComposerCharacterCount length={draft.text.length} limit={limit} />
              <VoiceInputButton
                target={{ kind: 'task', taskId: task.id }}
                stagedImageIds={stagedImages.map(image => image.id)}
                browserTarget={draft.target}
                disabled={busy || blocked}
              />
              <ComposerModelPicker taskId={task.id} model={model} align="end" />
              {task.status === 'running' ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void control(() => getDesktopApi().pauseTask({ taskId: task.id }))}
                  >
                    <Pause size={12} aria-hidden="true" />
                    <span>暂停</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void control(() => getDesktopApi().cancelTask({ taskId: task.id }))}
                  >
                    <Stop size={12} aria-hidden="true" />
                    <span>停止</span>
                  </Button>
                </>
              ) : (
                <ComposerSendButton
                  label={paused ? '发送介入指令' : '发送'}
                  variant={blocked || unconfigured || (stagedImages.length > 0 && !supportsImage) ? 'secondary' : 'primary'}
                disabled={busy || blocked || (!draft.text.trim() && !stagedImages.length)}
                />
              )}
            </div>
          </PromptInputToolbar>
        </PromptInput>
      </div>
    </div>
  );
}
