import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type RefObject, type SetStateAction } from 'react';
import { AlertTriangle, Check, ChevronDown, Expand, Globe, Refresh, Send, X } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { modelSupportsImage, sameStagedImageIds, selectWorkTasks, useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { ImageContextBar, imageFilesFromDataTransfer } from '../components/ImageContextBar.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import {
  Select,
  SelectContent,
  SelectIcon,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from '../components/ui/select.tsx';

const NO_TAB_VALUE = '__none__';
const NEW_TASK_VALUE = '__new_task__';
const COMMAND_BASE_HEIGHT = 268;
const COMMAND_MAX_HEIGHT = 360;

type Props = {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  target: BrowserTarget | undefined;
  setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
  request: RefObject<{ operationId: string; requestId: string; taskId?: string; text: string; stagedImageIds: string[] } | null>;
};

export function CommandBar({ draft, setDraft, target, setTarget, request }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<{ message: string; settings: boolean; runningTaskId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [escapeHint, setEscapeHint] = useState(false);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewOpenRef = useRef(false);
  // 在 Radix 的 document 捕获监听关闭弹层前先记录：这次 Esc 属于内层弹层。
  const escapeFromLayer = useRef(false);
  const escapeArmedUntil = useRef(0);
  const escapeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHeight = useRef(COMMAND_BASE_HEIGHT);
  const pendingHandoff = useRef<{
    id: string; text: string; imageIds: string[]; taskId: string | null; target?: BrowserTarget;
    timeout?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const resetPendingHandoff = () => {
    if (pendingHandoff.current) clearTimeout(pendingHandoff.current.timeout);
    pendingHandoff.current = null;
  };

  const companionState = useAppStore(state => state.companionState);
  const tree = useAppStore(state => state.browserTree);
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const refreshBrowser = useAppStore(state => state.refreshBrowser);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);
  const scope: ScreenInputScope = 'companion';
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const stagedImages = screenContext?.stagedImages ?? [];
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);

  const tasks = selectWorkTasks(workspace?.tasks ?? [], companionState?.homeTaskId ?? null).filter(task => task.archivedAt === null);
  const recentTasks = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const [attachedTaskId, setAttachedTaskId] = useState<string | null>(() => companionState?.commandTaskId ?? null);
  useEffect(() => {
    if (companionState?.commandTaskId !== undefined) setAttachedTaskId(companionState.commandTaskId ?? null);
  }, [companionState?.commandTaskId]);
  const attachedTask = attachedTaskId ? tasks.find(task => task.id === attachedTaskId) ?? null : null;
  useEffect(() => {
    if (attachedTaskId && workspace && !attachedTask) setAttachedTaskId(null);
  }, [attachedTaskId, workspace, attachedTask]);
  const attachedModel = attachedTask?.participants.find(
    participant => participant.sessionId === attachedTask.primarySessionId,
  )?.model;
  const activeModel = attachedModel?.provider && attachedModel.model ? attachedModel : agent?.settings.agent;
  const supportsImage = modelSupportsImage(agent, activeModel);

  const tabs = tree?.browsers.flatMap(browser =>
    browser.tabs.map(tab => ({ target: { browserId: browser.browserId, tabId: tab.tabId }, label: `${browser.browserName} · ${tab.title || tab.url}` })),
  ) ?? [];
  const targetExists = target ? tabs.some(item => item.target.browserId === target.browserId && item.target.tabId === target.tabId) : false;
  const staleTarget = Boolean(target && tree && !targetExists);

  const armEscapeHint = () => {
    escapeArmedUntil.current = Date.now() + 1800;
    setEscapeHint(true);
    if (escapeTimer.current) clearTimeout(escapeTimer.current);
    escapeTimer.current = setTimeout(() => {
      escapeTimer.current = null;
      escapeArmedUntil.current = 0;
      setEscapeHint(false);
    }, 1800);
  };

  useEffect(() => {
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      escapeFromLayer.current = Boolean(document.querySelector(
        '[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"]',
      ));
    };
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, []);

  useEffect(() => {
    input.current?.focus();
    const unsubscribe = getDesktopApi().onCompanionEvent(event => {
      if (event.kind === 'summon') input.current?.focus();
      else if (event.kind === 'escape-hint' && event.mode === 'command') armEscapeHint();
    });
    return () => {
      unsubscribe();
      resetPendingHandoff();
      if (escapeTimer.current) clearTimeout(escapeTimer.current);
    };
  }, []);

  useEffect(() => getDesktopApi().onCompanionEvent(event => {
    if (event.kind !== 'handoff-ack') return;
    const pending = pendingHandoff.current;
    if (!pending || event.handoffId !== pending.id) return;
    resetPendingHandoff();
    if (event.ok === false) {
      setError({ message: '图片交接未完成，原草稿已保留，请重试。', settings: false });
      return;
    }
    setDraft(current => current === pending.text ? '' : current);
    setTarget(current => {
      const matches = pending.target
        ? current?.browserId === pending.target.browserId && current.tabId === pending.target.tabId
        : current === undefined;
      return matches ? undefined : current;
    });
    setAttachedTaskId(current => current === pending.taskId ? null : current);
    request.current = null;
    clearStagedImagesForScope(scope, pending.imageIds);
    const changed = draft !== pending.text || target !== pending.target
      || stagedImages.some(image => !pending.imageIds.includes(image.id));
    void getDesktopApi().setCompanionDraftDirty({ dirty: changed }).catch(() => {});
  }), [scope, draft, target, stagedImages, clearStagedImagesForScope, request, setDraft, setTarget]);

  const updateDirty = (text: string, nextTarget: BrowserTarget | undefined) => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(text.length || nextTarget || stagedImages.length) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  };

  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(draft.length || target || stagedImages.length) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, [draft.length, target, stagedImages.length]);

  useEffect(() => {
    const newlineCount = draft ? draft.split('\n').length : 1;
    if (previewOpen) return;
    const hasOverflowText = Boolean(draft.length && input.current && input.current.scrollHeight > input.current.clientHeight + 4);
    const extraLines = Math.max(0, newlineCount - 2) * 20 + (hasOverflowText ? 24 : 0);
    const extraChrome = (error ? 36 : 0) + (escapeHint ? 20 : 0) + (attachedTask || recentTasks.length ? 26 : 0) + (staleTarget ? 22 : 0)
      + (stagedImages.length ? (stagedImages.length > 3 ? 64 : 32) : 0) + (screenContext?.error ? 28 : 0)
      + (stagedImages.length && !supportsImage ? 44 : 0);
    const contentHeight = Math.max(COMMAND_BASE_HEIGHT, Math.min(COMMAND_MAX_HEIGHT, COMMAND_BASE_HEIGHT + extraLines + extraChrome));
    const nextHeight = windowPickerOpen || modelPickerOpen ? COMMAND_MAX_HEIGHT : contentHeight;
    if (Math.abs(nextHeight - lastHeight.current) < 8) return;
    lastHeight.current = nextHeight;
    void getDesktopApi().resizeCompanion?.({ width: 560, height: nextHeight }).catch(() => {});
  }, [draft, error, escapeHint, attachedTask, recentTasks.length, staleTarget, stagedImages.length, supportsImage, screenContext?.error, windowPickerOpen, modelPickerOpen, previewOpen]);

  useEffect(() => {
    if (previewOpenRef.current === previewOpen) return;
    previewOpenRef.current = previewOpen;
    // 图片预览临时扩容到可清晰查看的尺寸，关闭后回到草稿高度。
    const size = previewOpen ? { width: 680, height: 520 } : { width: 560, height: lastHeight.current };
    void getDesktopApi().resizeCompanion?.(size).catch(() => {});
  }, [previewOpen]);

  const submit = async () => {
    const text = draft.trim();
    const stagedImageIds = stagedImages.map(image => image.id);
    if ((!text && !stagedImageIds.length) || submitting) return;
    if (stagedImageIds.length && !supportsImage) {
      setError({ message: '当前模型不支持图片输入，请先切换支持视觉的模型。', settings: true });
      return;
    }
    if (staleTarget) {
      setError({ message: '原附加网页已关闭，请重新选择或移除网页。', settings: false });
      return;
    }
    setSubmitting(true); setError(null);
    const api = getDesktopApi();
    const existingTaskId = request.current?.taskId;
    if (request.current && !sameStagedImageIds(request.current.stagedImageIds, stagedImageIds)) request.current = null;
    request.current ??= {
      operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text, stagedImageIds,
      ...(existingTaskId ? { taskId: existingTaskId } : {}),
    };
    const current = request.current;
    try {
      if (attachedTask) {
        let sent: { runId: string };
        if (attachedTask.status === 'paused') {
          sent = await api.interveneTask({
            taskId: attachedTask.id,
            text,
            requestId: current.requestId,
            ...(target ? { target } : {}),
            ...(stagedImageIds.length ? { stagedImageIds } : {}),
          });
        } else {
          sent = await api.sendTaskMessage({
            taskId: attachedTask.id,
            text,
            requestId: current.requestId,
            ...(target ? { target } : {}),
            ...(stagedImageIds.length ? { stagedImageIds } : {}),
          });
        }
        trackImageSubmission(scope, {
          taskId: attachedTask.id, runId: sent.runId, imageIds: current.stagedImageIds,
        });
        await api.setCompanionDraftDirty({ dirty: false });
        await refreshWorkspace();
        await refreshTask(attachedTask.id);
        await api.setCompanionMode({ mode: 'bubble', focus: false });
        setDraft(''); setTarget(undefined); setAttachedTaskId(null); request.current = null;
        return;
      }
      if (!current.taskId) current.taskId = (await api.createTask({ title: text.slice(0, 60) || 'WALLA 新任务', operationId: current.operationId })).id;
      const sent = await api.sendTaskMessage({
        taskId: current.taskId,
        text,
        requestId: current.requestId,
        ...(target ? { target } : {}),
        ...(stagedImageIds.length ? { stagedImageIds } : {}),
      });
      trackImageSubmission(scope, {
        taskId: current.taskId, runId: sent.runId, imageIds: current.stagedImageIds,
      });
      await api.setCompanionDraftDirty({ dirty: false });
      await refreshWorkspace();
      await api.setCompanionMode({ mode: 'bubble', focus: false });
      setDraft(''); setTarget(undefined); request.current = null;
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || target || stagedImages.length) }).catch(() => {});
      const failure = formatUiError(caught);
      const taskId = attachedTask?.id ?? current.taskId;
      if ((failure.code === 'INTERNAL_ERROR' || failure.code === null) && taskId) {
        try {
          const destination = attachedTask ?? (await api.getTask({ taskId })).task;
          const submission = await api.getTaskSubmission({
            taskId,
            sessionId: destination.primarySessionId,
            requestId: current.requestId,
            kind: destination.status === 'paused' ? 'intervention' : 'message',
            text: current.text,
            stagedImageIds: current.stagedImageIds,
            messageBaseline: 0,
          });
          if (submission === 'applied') {
            await api.setCompanionDraftDirty({ dirty: false });
            await refreshWorkspace();
            const appliedDetail = await refreshTask(taskId);
            const appliedRun = appliedDetail.runs.find(run => run.requestId === current.requestId);
            if (appliedRun) trackImageSubmission(scope, {
              taskId, runId: appliedRun.id, imageIds: current.stagedImageIds,
            });
            await api.setCompanionMode({ mode: 'bubble', focus: false });
            setDraft(''); setTarget(undefined); setAttachedTaskId(null); request.current = null;
            return;
          }
        } catch { /* Keep the original draft when reconciliation is unavailable. */ }
      }
      const unconfiguredModel = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
      const runningTask = tasks?.find(task => task.status === 'running');
      const waitingTask = tasks?.find(task => task.status === 'waiting');
      const authOrConfigLock = unconfiguredModel || (failure.code === 'GOALLEAD_409' && !runningTask && !waitingTask && /模型|提供商|配置|登录|认证/.test(failure.message));
      const busyTask = !authOrConfigLock && failure.code === 'GOALLEAD_409' ? (runningTask ?? waitingTask) : undefined;
      setError({
        message: busyTask ? '已有任务正在执行，请在工作台查看。' : failure.message,
        settings: authOrConfigLock,
        runningTaskId: busyTask?.id,
      });
    } finally { setSubmitting(false); }
  };

  const onSectionKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
    // 内层 Radix 弹层（Select/Popover/Dialog）优先消费 Escape，绝不连带收起小窗。
    if (escapeFromLayer.current || modelPickerOpen || windowPickerOpen
      || document.querySelector('[role="dialog"], [role="listbox"], [data-radix-popper-content-wrapper]')) return;
    if (draft.length > 0 || target || stagedImages.length > 0) {
      event.preventDefault();
      if (Date.now() <= escapeArmedUntil.current) {
        if (escapeTimer.current) clearTimeout(escapeTimer.current);
        escapeTimer.current = null;
        escapeArmedUntil.current = 0;
        setEscapeHint(false);
        void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false });
      } else {
        armEscapeHint();
      }
    } else {
      event.preventDefault();
      void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false });
    }
  };

  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const selectValue = targetExists && target ? JSON.stringify(target) : NO_TAB_VALUE;

  return (
    <section
      className="companion-card command-bar"
      aria-label="WALLA 投喂口"
      onKeyDown={onSectionKeyDown}
      onPaste={event => {
        if (submitting) return;
        const hasFiles = event.clipboardData.files.length > 0
          || Array.from(event.clipboardData.items).some(item => item.kind === 'file');
        if (!hasFiles) return;
        event.preventDefault();
        void imageFilesFromDataTransfer(event.clipboardData).then(files => {
          if (files.length) void stageImageFiles(scope, files, 'paste');
        });
      }}
      onDragOver={event => {
        if (!submitting && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
      }}
      onDrop={event => {
        if (submitting) return;
        event.preventDefault();
        void imageFilesFromDataTransfer(event.dataTransfer).then(files => {
          if (files.length) void stageImageFiles(scope, files, 'drop');
        });
      }}
    >
      <header className="command-header">
        <div className="command-brand-group">
          <strong>WALLA</strong>
          <ComposerModelPicker
            taskId={attachedTask?.id}
            model={activeModel}
            triggerVariant="pill"
            align="start"
            side="bottom"
            onOpenChange={setModelPickerOpen}
          />
        </div>
        <div className="command-header-actions">
          <button
            type="button"
            className="companion-btn companion-btn-ghost companion-btn-sm"
            onClick={() => void (async () => {
              if (pendingHandoff.current) return;
              const hasHandoff = Boolean(draft.trim() || stagedImages.length || (target && !staleTarget));
              const handoffId = hasHandoff ? crypto.randomUUID() : null;
              pendingHandoff.current = handoffId ? {
                id: handoffId,
                text: draft,
                imageIds: stagedImages.map(image => image.id),
                taskId: attachedTask?.id ?? null,
                ...(target && !staleTarget ? { target } : {}),
              } : null;
              if (pendingHandoff.current) {
                const pendingId = pendingHandoff.current.id;
                pendingHandoff.current.timeout = setTimeout(() => {
                  if (pendingHandoff.current?.id !== pendingId) return;
                  resetPendingHandoff();
                  setError({ message: '交接未完成，草稿已保留，请重试。', settings: false });
                }, 10000);
              }
              try {
                await getDesktopApi().openMainWindow({
                  view: 'workbench',
                  ...(attachedTask ? { taskId: attachedTask.id } : {}),
                  ...(hasHandoff
                    ? {
                      handoff: {
                        text: draft,
                        taskId: attachedTask?.id ?? null,
                        ...(handoffId ? { handoffId } : {}),
                        ...(target && !staleTarget ? { target } : {}),
                        ...(stagedImages.length ? { stagedImageIds: stagedImages.map(image => image.id) } : {}),
                      },
                    }
                    : {}),
                });
              } catch (caught) {
                if (pendingHandoff.current?.id === handoffId) resetPendingHandoff();
                setError({ message: formatUiError(caught).message, settings: false });
              }
            })()}
          >
            <Expand size={13} strokeWidth={1.6} aria-hidden="true" />
            <span>在工作台展开</span>
          </button>
          <button
            type="button"
            className="companion-btn companion-btn-ghost companion-icon-btn"
            aria-label="收起投喂口"
            onClick={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false })}
          >
            <X size={14} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </header>

      {(attachedTask || recentTasks.length > 0) && (
        <div className="command-task-strip">
          <span className="command-context-label">{attachedTask ? '追问任务' : '目标'}</span>
          <Select
            disabled={submitting}
            value={attachedTask?.id ?? NEW_TASK_VALUE}
            onValueChange={value => {
              const nextId = value === NEW_TASK_VALUE ? null : value;
              setAttachedTaskId(nextId);
              request.current = null;
            }}
          >
            <SelectTrigger unstyled className="command-select-trigger command-task-trigger" aria-label="发送目标">
              <SelectValue />
              <SelectIcon className="command-select-chevron">
                <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
              </SelectIcon>
            </SelectTrigger>
            <SelectPortal>
              <SelectContent unstyled className="companion-select-content" position="popper" sideOffset={4}>
                <SelectViewport className="companion-select-viewport">
                  <SelectItem unstyled className="companion-select-item" value={NEW_TASK_VALUE}>
                    <SelectItemIndicator className="companion-select-check">
                      <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                    </SelectItemIndicator>
                    <SelectItemText>新建任务</SelectItemText>
                  </SelectItem>
                  {recentTasks.map(item => (
                    <SelectItem unstyled className="companion-select-item" key={item.id} value={item.id}>
                      <SelectItemIndicator className="companion-select-check">
                        <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                      </SelectItemIndicator>
                      <SelectItemText>{`追问：${item.title}`}</SelectItemText>
                    </SelectItem>
                  ))}
                </SelectViewport>
              </SelectContent>
            </SelectPortal>
          </Select>
          {attachedTask && (
            <button
              type="button"
              className="companion-btn companion-btn-ghost companion-btn-sm"
              onClick={() => { setAttachedTaskId(null); request.current = null; }}
            >
              改为新任务
            </button>
          )}
        </div>
      )}

      <ImageContextBar
        scope={scope}
        compact
        disabled={submitting}
        supportsImage={supportsImage}
        onWindowPickerOpenChange={setWindowPickerOpen}
        onPreviewOpenChange={setPreviewOpen}
        onOpenModelSettings={() => void getDesktopApi().openMainWindow({
          view: 'settings', settingsSection: 'model-usage',
          ...(attachedTask ? { taskId: attachedTask.id } : {}),
        })}
      />

      <div className="command-context">
        {tabs.length > 0 ? (
          <>
            <span className="command-context-label">
              <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>网页</span>
            </span>
            <Select
              disabled={submitting}
              value={selectValue}
              onValueChange={value => {
                const next = value === NO_TAB_VALUE
                  ? undefined
                  : tabs.find(item => JSON.stringify(item.target) === value)?.target;
                setTarget(next); request.current = null; updateDirty(draft, next);
              }}
            >
              <SelectTrigger unstyled className="command-select-trigger" aria-label="网页标签">
                <SelectValue />
                <SelectIcon className="command-select-chevron">
                  <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                </SelectIcon>
              </SelectTrigger>
              <SelectPortal>
                <SelectContent unstyled className="companion-select-content" position="popper" sideOffset={4}>
                  <SelectViewport className="companion-select-viewport">
                    <SelectItem unstyled className="companion-select-item" value={NO_TAB_VALUE}>
                      <SelectItemIndicator className="companion-select-check">
                        <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                      </SelectItemIndicator>
                      <SelectItemText>不附加网页</SelectItemText>
                    </SelectItem>
                    {tabs.map(item => {
                      const serialized = JSON.stringify(item.target);
                      return (
                        <SelectItem unstyled className="companion-select-item" key={serialized} value={serialized}>
                          <SelectItemIndicator className="companion-select-check">
                            <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                          </SelectItemIndicator>
                          <SelectItemText>{item.label}</SelectItemText>
                        </SelectItem>
                      );
                    })}
                  </SelectViewport>
                </SelectContent>
              </SelectPortal>
            </Select>
            <button
              type="button"
              className="companion-btn companion-btn-ghost companion-icon-btn"
              aria-label="刷新网页标签"
              onClick={() => void refreshBrowser().catch(caught => setError({ message: formatUiError(caught).message, settings: false }))}
            >
              <Refresh size={13} strokeWidth={1.6} aria-hidden="true" />
            </button>
            {target && (
              <button
                type="button"
                className="companion-btn companion-btn-secondary companion-btn-sm"
                onClick={() => { setTarget(undefined); request.current = null; updateDirty(draft, undefined); }}
              >
                移除网页
              </button>
            )}
          </>
        ) : staleTarget ? (
          <div className="command-context-empty">
            <span className="command-context-label command-stale-warning">
              <AlertTriangle size={13} strokeWidth={1.6} aria-hidden="true" />
              <span>原附加网页已关闭</span>
            </span>
            <div className="command-context-actions">
              <button
                type="button"
                className="companion-btn companion-btn-secondary companion-btn-sm"
                onClick={() => { setTarget(undefined); setError(null); request.current = null; updateDirty(draft, undefined); }}
              >
                移除网页
              </button>
              <button
                type="button"
                className="companion-btn companion-btn-ghost companion-icon-btn"
                aria-label="刷新网页标签"
                onClick={() => void refreshBrowser().catch(caught => setError({ message: formatUiError(caught).message, settings: false }))}
              >
                <Refresh size={13} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div className="command-context-empty">
            <span className="command-context-label">
              <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>连接日常浏览器后可附加网页</span>
            </span>
            <div className="command-context-actions">
              <button
                type="button"
                className="companion-btn companion-btn-ghost companion-btn-sm"
                onClick={() => void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'browser' })}
              >
                去连接
              </button>
              <button
                type="button"
                className="companion-btn companion-btn-ghost companion-icon-btn"
                aria-label="刷新网页标签"
                onClick={() => void refreshBrowser().catch(caught => setError({ message: formatUiError(caught).message, settings: false }))}
              >
                <Refresh size={13} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      {staleTarget && tabs.length > 0 && (
        <div className="command-stale-note" role="status">原附加网页已关闭，可重新选择或移除。</div>
      )}

      <textarea
        ref={input}
        data-testid="companion-command-input"
        aria-label={attachedTask ? `继续追问：${attachedTask.title}` : '告诉 WALLA 要做什么'}
        disabled={submitting}
        placeholder={attachedTask ? `继续追问「${attachedTask.title}」…` : '告诉 WALLA 要做什么…'}
        maxLength={20000}
        value={draft}
        onChange={event => {
          const value = event.target.value;
          setDraft(value);
          const current = request.current;
          request.current = current?.taskId
            ? { ...current, requestId: crypto.randomUUID(), text: value }
            : null;
          if (error) setError(null);
          updateDirty(value, target);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
        }}
      />

      {error && (
        <div className="command-error" role="alert">
          <span className="command-error-text">{error.message}</span>
          <div className="command-error-actions">
            {(error.settings || error.runningTaskId) && (
              <button
                type="button"
                className="companion-btn companion-btn-secondary companion-btn-sm"
                onClick={() => void getDesktopApi().openMainWindow(
                  error.settings
                    ? { view: 'settings', settingsSection: 'model-usage' }
                    : { view: 'workbench', ...(error.runningTaskId ? { taskId: error.runningTaskId } : {}) },
                )}
              >
                {error.settings ? '配置模型' : '打开工作台'}
              </button>
            )}
            <button
              type="button"
              className="companion-btn companion-btn-ghost companion-icon-btn"
              aria-label="关闭提示"
              onClick={() => setError(null)}
            >
              <X size={12} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <footer>
        <span className="command-hint">
          {escapeHint ? '再按一次 Esc 收起（草稿已保留）' : 'Enter 发送 · Shift+Enter 换行'}
        </span>
        <button
          type="button"
          className={unconfigured || (stagedImages.length && !supportsImage)
            ? 'companion-btn companion-btn-secondary'
            : 'companion-btn companion-btn-primary'}
          disabled={submitting || (!draft.trim() && !stagedImages.length)}
          onClick={() => void submit()}
        >
          <Send size={13} strokeWidth={1.7} aria-hidden="true" />
          <span>{submitting ? '正在发送' : attachedTask ? '继续追问' : '交给 WALLA'}</span>
        </button>
      </footer>
    </section>
  );
}
