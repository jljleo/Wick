import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { AtSign, ChevronRight, Plus, Sparkles, TaskSquare, X } from 'reicon-react';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { modelSupportsImage, needsBrowserOutcomeReview, sameStagedImageIds, selectWorkTasks, useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { BrowserContextChip, BrowserContextPicker, ComposerCharacterCount, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { appendVoiceTranscript, VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { ImageContextBar } from '../components/ImageContextBar.tsx';
import { useBrowserChoices } from '../hooks/use-browser-choices.ts';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { HOME_TITLE } from '../store/app-store.ts';
import { ExecutionTimeline } from './ExecutionTimeline.tsx';
import { InterventionPanel } from './InterventionPanel.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../components/ui/popover.tsx';
import type { TaskSummary } from '../../storage/workspace-contract.ts';

export type PermanentDraftState = {
  text: string;
  targetId: string | null;
  todo: boolean;
  browserTarget?: BrowserTarget;
};

export type PermanentOperationState = {
  operationId: string;
  requestId: string;
  text: string;
  stagedImageIds: string[];
  taskId?: string;
} | null;

function findMentionMatch(value: string, cursor: number): { position: number; query: string } | null {
  if (cursor <= 0) return null;
  const before = value.slice(0, cursor);
  const atIndex = before.lastIndexOf('@');
  if (atIndex < 0) return null;
  const prevChar = atIndex > 0 ? before[atIndex - 1] : '';
  if (prevChar && /[A-Za-z0-9._+-]/.test(prevChar)) return null;
  const query = before.slice(atIndex + 1);
  if (/\s/.test(query) || query.length > 40) return null;
  return { position: atIndex, query };
}

function stripMentionText(text: string, span: { position: number; end: number } | null): string {
  return span !== null && text[span.position] === '@'
    ? text.slice(0, span.position) + text.slice(span.end)
    : text;
}

function TaskReference({ task, onSelectTask }: { task: TaskSummary; onSelectTask: (id: string | null) => void }) {
  const status = getTaskStatusMeta(task);
  return (
    <button
      type="button"
      aria-label={`打开任务 ${task.title}`}
      onClick={() => onSelectTask(task.id)}
      className="task-reference flex w-full min-w-0 items-center justify-between gap-3 rounded-xl bg-[var(--bg-card)]/75 px-3 py-2 text-left transition-colors hover:bg-[var(--bg-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
    >
      <span className="flex min-w-0 items-center gap-2">
        <TaskSquare size={14} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
        <span className="truncate text-[14px] font-medium text-[var(--text-primary)]">{task.title}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Badge variant={status.variant}>{status.label}</Badge>
        <ChevronRight size={13} className="text-[var(--text-muted)]" aria-hidden="true" />
      </span>
    </button>
  );
}

export function PermanentChatView({
  draft,
  setDraft,
  operation,
  unconfigured,
  onOpenSettings,
  onSelectTask,
  taskReferenceIds,
  onTaskCreated,
}: {
  draft: PermanentDraftState;
  setDraft: Dispatch<SetStateAction<PermanentDraftState>>;
  operation: RefObject<PermanentOperationState>;
  unconfigured: boolean;
  onOpenSettings: (section?: SettingsSection) => void;
  onSelectTask: (id: string | null) => void;
  taskReferenceIds: string[];
  onTaskCreated: (taskId: string) => void;
}) {
  const workspace = useAppStore(state => state.workspace);
  const agent = useAppStore(state => state.agentState);
  const browserTree = useAppStore(state => state.browserTree);
  const companionState = useAppStore(state => state.companionState);
  const homeTaskId = companionState?.homeTaskId ?? null;
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const scope: ScreenInputScope = 'permanent';
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const stagedImages = screenContext?.stagedImages ?? [];
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const { text, targetId, todo, browserTarget } = draft;
  const setText = (next: string | ((current: string) => string)) =>
    setDraft(current => ({ ...current, text: typeof next === 'function' ? next(current.text) : next }));
  const setTargetId = (nextId: string | null) => setDraft(current => ({ ...current, targetId: nextId }));
  const setTodo = (next: boolean | ((current: boolean) => boolean)) =>
    setDraft(current => ({ ...current, todo: typeof next === 'function' ? next(current.todo) : next }));
  const setBrowserTarget = (next?: BrowserTarget) => {
    setDraft(current => ({ ...current, browserTarget: next }));
    operation.current = null;
  };

  const [pickerOpen, setPickerOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [voiceHint, setVoiceHint] = useState('');
  const composingRef = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
  }, []);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const mentionSpan = useRef<{ position: number; end: number } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const tasks = workspace?.tasks ?? [];
  const workTasks = selectWorkTasks(tasks, homeTaskId).filter(task => !task.archivedAt);
  const filteredTasks = mentionQuery
    ? workTasks.filter(task => task.title.toLocaleLowerCase().includes(mentionQuery.toLocaleLowerCase()))
    : workTasks;
  const safeIndex = filteredTasks.length ? Math.min(index, filteredTasks.length - 1) : 0;
  const target = workTasks.find(task => task.id === targetId);
  const home = tasks.find(task => task.id === homeTaskId && !task.archivedAt);
  const homeDetail = home ? details[home.id] : undefined;
  const homeRunId = homeDetail?.runs.at(-1)?.id ?? home?.latestRun?.id ?? null;
  const taskReferences = taskReferenceIds.flatMap(id => {
    const task = tasks.find(item => item.id === id);
    return task ? [task] : [];
  });
  const ids = [home?.id].filter((id): id is string => Boolean(id));
  const fingerprint = ids.join(',');
  const imageDrop = useImagePasteDrop({
    disabled: sending || workspace?.busy === true,
    stage: (files, source) => { void stageImageFiles(scope, files, source); },
  });
  const browserChoiceState = useBrowserChoices(browserTree);
  const browserChoices = browserChoiceState.choices;
  const staleBrowserTarget = browserChoiceState.stale(browserTarget);

  const stream = [
    ...(home
      ? (details[home.id]?.messages ?? []).map(message => ({
          at: message.at,
          key: message.id,
          node: (
            <Message
              key={message.id}
              role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
              content={message.text}
            />
          ),
        }))
      : []),
    ...taskReferences.map(task => ({
      at: task.createdAt,
      key: task.id,
      node: <TaskReference key={task.id} task={task} onSelectTask={onSelectTask} />,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));

  useEffect(() => {
    for (const id of ids) {
      if (!details[id]) void refreshTask(id).catch(() => {});
    }
  }, [fingerprint, refreshTask]);

  useEffect(() => {
    if (!voiceDrafts.some(draft => draft.target.kind === 'home')) return;
    const consumed = consumeVoiceDraft(draft => draft.target.kind === 'home');
    if (!consumed) return;
    // A Home draft must never inherit a stale task/mention/new-task destination.
    setDraft(current => ({
      ...current,
      text: appendVoiceTranscript(current.text, consumed.text),
      targetId: null,
      todo: false,
    }));
    operation.current = null;
    setError('');
    setVoiceHint(consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    textareaRef.current?.focus();
  }, [consumeVoiceDraft, setDraft, voiceDrafts]);

  const choose = (id: string) => {
    const span = mentionSpan.current;
    setDraft(current => ({
      ...current,
      targetId: id,
      todo: false,
      text: stripMentionText(current.text, span),
    }));
    mentionSpan.current = null;
    setMentionQuery('');
    setPickerOpen(false);
    setIndex(0);
    operation.current = null;
  };

  const send = async () => {
    const isTodo = todo || text.startsWith('/task ');
    const content = (text.startsWith('/task ') ? text.slice(6) : text).trim();
    const stagedImageIds = stagedImages.map(image => image.id);
    if (!content && !stagedImageIds.length) return;
    if (sending) return;
    if (workspace?.busy) {
      // 静默吞掉回车会让用户以为草稿丢了；先明确说清为什么没发。
      setError('工作台正在同步，请稍候再发送。');
      return;
    }
    if (staleBrowserTarget) {
      setError('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    if (targetId && !target) {
      setError('所选任务已不可用，请重新选择。');
      return;
    }
    if (targetId && text.startsWith('/task ')) {
      setError('已指定任务，请移除 /task 命令或取消指定任务。');
      return;
    }
    const existing = target ?? (!isTodo ? home : undefined);
    const destinationModel = existing?.participants.find(
      participant => participant.sessionId === existing.primarySessionId,
    )?.model ?? agent?.settings.agent;
    if (stagedImageIds.length && !modelSupportsImage(agent, destinationModel)) {
      setError('当前模型不支持图片输入，请先切换支持视觉的模型。');
      return;
    }
    const limit = existing?.status === 'paused' ? 4000 : 20000;
    if (content.length > limit) {
      setError(`内容不能超过 ${limit} 字。`);
      return;
    }
    if (
      existing &&
      (existing.archivedAt || existing.status === 'running' || existing.pending.length || needsBrowserOutcomeReview(existing))
    ) {
      setError('请先处理任务当前状态。');
      return;
    }
    if (operation.current && !sameStagedImageIds(operation.current.stagedImageIds, stagedImageIds)) {
      const current = operation.current;
      operation.current = current.taskId
        ? { ...current, requestId: crypto.randomUUID(), text: content, stagedImageIds }
        : null;
    }
    const messageBaseline = existing ? (details[existing.id]?.messages.length ?? 0) : 0;
    const pending = operation.current ?? {
      operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: content, stagedImageIds,
    };
    operation.current = pending;
    setSending(true);
    setError('');
    try {
      let destination = existing;
      if (!destination) {
        if (pending.taskId) {
          destination = (await getDesktopApi().getTask({ taskId: pending.taskId })).task;
        } else {
          destination = await getDesktopApi().createTask({
            title: isTodo ? content.slice(0, 160) || '图片任务' : HOME_TITLE,
            operationId: pending.operationId,
          });
          pending.taskId = destination.id;
        }
        if (isTodo) onTaskCreated(destination.id);
        if (!isTodo) await getDesktopApi().setAppPreferences({ homeTaskId: destination.id });
      }
      const input = {
        taskId: destination.id,
        text: pending.text,
        requestId: pending.requestId,
        ...(browserTarget ? { target: browserTarget } : {}),
        ...(pending.stagedImageIds.length ? { stagedImageIds: pending.stagedImageIds } : {}),
      };
      const sent = destination.status === 'paused'
        ? await getDesktopApi().interveneTask(input)
        : await getDesktopApi().sendTaskMessage(input);
      trackImageSubmission(scope, {
        taskId: destination.id, runId: sent.runId, imageIds: pending.stagedImageIds,
      });
      setText('');
      setTargetId(null);
      setTodo(false);
      setBrowserTarget(undefined);
      operation.current = null;
      await refreshWorkspace();
      await refreshTask(destination.id);
    } catch (caught) {
      const failure = formatUiError(caught);
      const taskId = existing?.id ?? pending.taskId;
      if ((failure.code === 'INTERNAL_ERROR' || failure.code === null) && taskId) {
        try {
          const destination = existing ?? (await getDesktopApi().getTask({ taskId })).task;
          const submission = await getDesktopApi().getTaskSubmission({
            taskId,
            sessionId: destination.primarySessionId,
            requestId: pending.requestId,
            kind: destination.status === 'paused' ? 'intervention' : 'message',
            text: pending.text,
            stagedImageIds: pending.stagedImageIds,
            messageBaseline,
          });
          if (submission === 'applied') {
            const appliedDetail = await getDesktopApi().getTask({ taskId });
            const appliedRun = appliedDetail.runs.find(run => run.requestId === pending.requestId);
            if (appliedRun) trackImageSubmission(scope, {
              taskId, runId: appliedRun.id, imageIds: pending.stagedImageIds,
            });
            setText('');
            setTargetId(null);
            setTodo(false);
            setBrowserTarget(undefined);
            operation.current = null;
            await refreshWorkspace();
            await refreshTask(taskId);
            return;
          }
        } catch { /* Keep the original draft when reconciliation is unavailable. */ }
      }
      setError(failure.message);
    } finally {
      setSending(false);
    }
  };

  const activeDestination = target ?? (!todo && !text.startsWith('/task ') ? home : undefined);
  const activeModel = activeDestination?.participants.find(
    participant => participant.sessionId === activeDestination.primarySessionId,
  )?.model ?? agent?.settings.agent;
  const supportsImage = modelSupportsImage(agent, activeModel);
  const activeLimit = activeDestination?.status === 'paused' ? 4000 : 20000;
  const targetBlocked = Boolean(
    (target && (target.archivedAt || target.status === 'running' || target.pending.length || needsBrowserOutcomeReview(target)))
    // Home 卡在运行/等待/待核随时也只有这里能救，发送必须降级。
    || (home && (home.archivedAt || home.status === 'running' || home.pending.length > 0 || needsBrowserOutcomeReview(home))),
  );
  const showSuggestion = Boolean(
    !companionState?.suggestionDismissed
      && !todo
      && !targetId
      && home
      && (details[home.id]?.messages.length ?? 0) > 0,
  );
  const thinking = sending || home?.status === 'running';
  const taskMode = todo || text.startsWith('/task ');
  const intervene = (action: 'pause' | 'cancel') => {
    if (!home) return;
    const call = action === 'pause' ? getDesktopApi().pauseTask({ taskId: home.id }) : getDesktopApi().cancelTask({ taskId: home.id });
    void call
      .then(() => Promise.all([refreshWorkspace(), refreshTask(home.id)]))
      .catch(caught => setError(formatUiError(caught).message));
  };

  return (
    <div className="permanent-chat walla-dot-canvas flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="permanent-stream min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex min-h-full w-full max-w-[768px] flex-col gap-3.5">
          {stream.length === 0 ? (
            unconfigured ? (
              <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col items-center justify-center gap-4 py-6 text-center">
                <div className="h-14 w-14">
                  <WallaBuddySvg mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
                </div>
                <h2 className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  尚未配置模型
                </h2>
                <Button type="button" variant="primary" size="md" onClick={() => onOpenSettings('model-usage')}>
                  前往配置模型
                </Button>
              </div>
            ) : (
            <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
              <div className="mb-3 h-14 w-14">
                <WallaBuddySvg mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
              </div>
              <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                {HOME_TITLE}
              </h2>
            </div>
            )
          ) : null}

          {stream.map(item => item.node)}

          {home && <InterventionPanel task={home} />}

          {home && (home.status === 'running' || home.paused) && (
            <div className="flex flex-wrap items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
              <span>{home.paused ? '专属对话已暂停' : 'WALLA 正在执行专属对话'}</span>
              <Button type="button" variant="secondary" size="xs" onClick={() => intervene('pause')}>暂停</Button>
              <Button type="button" variant="secondary" size="xs" onClick={() => intervene('cancel')}>停止</Button>
            </div>
          )}

          {home && homeDetail && <ExecutionTimeline detail={homeDetail} runId={homeRunId} />}

          {thinking && (
            <div role="status" className="flex items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-solid)]" />
              <span>WALLA 正在思考…</span>
            </div>
          )}

          {showSuggestion && (
            <div className="permanent-suggestion flex items-center justify-between gap-3 rounded-lg bg-[var(--accent-soft)]/45 px-3.5 py-2 text-[12px]">
              <div className="flex items-center gap-2 text-[var(--text-primary)]">
                <Sparkles size={14} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                <span>有需要持续跟进的事情？</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setTodo(true);
                    setTargetId(null);
                    void getDesktopApi().setAppPreferences({ suggestionDismissed: true }).catch(() => {});
                  }}
                >
                  转为任务执行
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="关闭建议"
                  className="h-6 w-6"
                  onClick={() => void getDesktopApi().setAppPreferences({ suggestionDismissed: true }).catch(() => {})}
                >
                  <X size={13} aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-[var(--bg-app)] px-6 pt-1 pb-3.5">
        <div className="mx-auto w-full max-w-[768px]">
          <Popover open={pickerOpen} onOpenChange={open => {
            setPickerOpen(open);
            if (!open) setMentionQuery('');
          }}>
          <PromptInput
            className="permanent-composer"
            onPaste={imageDrop.onPaste}
            onDragOver={imageDrop.onDragOver}
            onDrop={imageDrop.onDrop}
            onSubmit={event => {
              event.preventDefault();
              void send();
            }}
          >
            {/* 锚定整个 Composer 顶部，让 @ 列表在输入区上方展开而不是盖住正文。 */}
            <PopoverAnchor asChild>
              <div className="h-0 w-full" aria-hidden="true" />
            </PopoverAnchor>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <ImageContextBar
                scope={scope}
                disabled={sending || workspace?.busy}
                supportsImage={supportsImage}
                onOpenModelSettings={() => void getDesktopApi().openMainWindow({
                  view: 'settings', settingsSection: 'model-usage',
                  ...(activeDestination ? { taskId: activeDestination.id } : {}),
                })}
              />
              {target && (
                <span className="mention-chip inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--accent-soft)] py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-[var(--accent-text)]">
                  <span className="min-w-0 truncate">@{target.title}</span>
                  <Button type="button" variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="取消指定任务" onClick={() => { setTargetId(null); operation.current = null; }}>
                    <X size={11} aria-hidden="true" />
                  </Button>
                </span>
              )}
              {todo && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-[var(--accent-text)]">
                  独立任务
                  <Button type="button" variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="取消独立任务" onClick={() => { setTodo(false); operation.current = null; }}>
                    <X size={11} aria-hidden="true" />
                  </Button>
                </span>
              )}
              {browserTarget && (
                <BrowserContextChip
                  label={browserChoiceState.labelFor(browserTarget)}
                  stale={staleBrowserTarget}
                  onRemove={() => setBrowserTarget(undefined)}
                />
              )}
            </div>

          <PromptInputTextarea
            ref={textareaRef}
            aria-label="WALLA 消息"
            placeholder="告诉 WALLA 你想做什么…"
            value={text}
            onChange={event => {
              const value = event.target.value;
              const cursor = event.target.selectionStart;
              setText(value);
              const current = operation.current;
              operation.current = current?.taskId
                ? { ...current, requestId: crypto.randomUUID(), text: value }
                : null;
              const composing = (event.nativeEvent as InputEvent).isComposing;
              if (!composing) {
                const match = findMentionMatch(value, cursor);
                if (match) {
                  mentionSpan.current = { position: match.position, end: cursor };
                  setMentionQuery(match.query);
                  setIndex(0);
                  setPickerOpen(true);
                } else {
                  mentionSpan.current = null;
                  setMentionQuery('');
                  setPickerOpen(false);
                }
              }
            }}
            onBlur={event => {
              // 焦点移到 @ 触发按钮或弹层内容时不要靠 120ms 定时器误关。
              const related = event.relatedTarget;
              if (related instanceof Element
                && (related.closest('.mention-picker') || related.closest('[data-mention-trigger]'))) return;
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              blurTimerRef.current = setTimeout(() => {
                blurTimerRef.current = null;
                const active = document.activeElement;
                if (active !== textareaRef.current
                  && !active?.closest('.mention-picker')
                  && !active?.closest('[data-mention-trigger]')) setPickerOpen(false);
              }, 120);
            }}
            onCompositionEnd={() => { composingRef.current = false; }}
            onCompositionStart={() => { composingRef.current = true; }}
            onKeyDown={event => {
              if (pickerOpen && event.key === 'ArrowDown') {
                event.preventDefault();
                setIndex(value => Math.min(value + 1, Math.max(0, filteredTasks.length - 1)));
              } else if (pickerOpen && event.key === 'ArrowUp') {
                event.preventDefault();
                setIndex(value => Math.max(0, value - 1));
              } else if (pickerOpen && event.key === 'Escape') {
                event.preventDefault();
                setPickerOpen(false);
              } else if (pickerOpen && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                // 列表打开时空列表也不能跌落成发送：回车只负责收掉列表。
                event.preventDefault();
                const candidate = filteredTasks[safeIndex];
                if (candidate) choose(candidate.id);
                else { setPickerOpen(false); setMentionQuery(''); }
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !composingRef.current) {
                event.preventDefault();
                void send();
              }
            }}
          />

          <PromptInputToolbar className="permanent-actions">
            <div className="flex flex-wrap items-center gap-1">
              <BrowserContextPicker
                choices={browserChoices}
                value={browserTarget}
                disabled={sending}
                onChange={setBrowserTarget}
              />
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    data-mention-trigger=""
                    variant={todo || target ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    aria-label="选择任务目的地"
                    title="选择任务目的地"
                    onClick={() => {
                      setMentionQuery('');
                    }}
                  >
                    <AtSign size={14} aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="mention-picker min-w-[220px] max-w-[320px]"
                  onOpenAutoFocus={event => event.preventDefault()}
                >
                    <button
                      type="button"
                      className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                      onClick={() => {
                        const span = mentionSpan.current;
                        setDraft(current => ({ ...current, text: stripMentionText(current.text, span) }));
                        mentionSpan.current = null;
                        setMentionQuery('');
                        setTodo(true);
                        setTargetId(null);
                        setPickerOpen(false);
                        operation.current = null;
                      }}
                    >
                      <Plus size={13} aria-hidden="true" />
                      <span>新建独立任务</span>
                    </button>
                    <div role="listbox" aria-label="选择任务" className="grid max-h-[220px] gap-0.5 overflow-y-auto">
                      {filteredTasks.map((task, i) => (
                        <button
                          role="option"
                          aria-selected={i === safeIndex}
                          type="button"
                          key={task.id}
                          onClick={() => choose(task.id)}
                          className={cn(
                            'flex w-full items-center justify-between truncate rounded-lg border-0 px-2.5 py-2 text-left text-[12px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]',
                            i === safeIndex && 'bg-[var(--bg-hover)] font-medium',
                          )}
                        >
                          <span className="truncate">{task.title}</span>
                        </button>
                      ))}
                      {!filteredTasks.length && (
                        <p className="m-0 px-2.5 py-2 text-[12px] text-[var(--text-muted)]">
                          {mentionQuery ? '没有匹配的任务' : '暂无任务'}
                        </p>
                      )}
                    </div>
                </PopoverContent>
            </div>

            <div className="flex min-w-0 items-center gap-2">
              <ComposerCharacterCount length={text.length} limit={activeLimit} />
              <VoiceInputButton
                target={target ? { kind: 'task', taskId: target.id } : { kind: 'home' }}
                stagedImageIds={stagedImages.map(image => image.id)}
                browserTarget={browserTarget}
                disabled={sending || workspace?.busy === true || taskMode}
              />
              <ComposerModelPicker taskId={activeDestination?.id} model={activeModel} align="end" />
              <ComposerSendButton
                variant={unconfigured || targetBlocked || (stagedImages.length > 0 && !supportsImage) ? 'secondary' : 'primary'}
                disabled={sending || workspace?.busy || (!text.trim() && !stagedImages.length)}
              />
            </div>
          </PromptInputToolbar>

          {error && (
            <p role="alert" className="workbench-error mt-2 mb-0 text-[12px] text-[var(--status-red)]">
              {error}
            </p>
          )}
          {voiceHint && (
            <p role="status" className="mt-2 mb-0 text-[12px] text-[var(--text-muted)]">{voiceHint}</p>
          )}
        </PromptInput>
          </Popover>
        </div>
      </div>
    </div>
  );
}
