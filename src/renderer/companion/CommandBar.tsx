import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type RefObject, type SetStateAction } from 'react';
import * as Select from '@radix-ui/react-select';
import { AlertTriangle, Check, ChevronDown, Expand, Globe, Refresh, Send, X } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { selectWorkTasks, useAppStore } from '../store/app-store.ts';

const NO_TAB_VALUE = '__none__';
const NEW_TASK_VALUE = '__new_task__';
const COMMAND_BASE_HEIGHT = 196;
const COMMAND_MAX_HEIGHT = 320;

type Props = {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  target: BrowserTarget | undefined;
  setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
  request: RefObject<{ operationId: string; requestId: string; taskId?: string } | null>;
};

export function CommandBar({ draft, setDraft, target, setTarget, request }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<{ message: string; settings: boolean; runningTaskId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [escapeHint, setEscapeHint] = useState(false);
  const escapeArmedUntil = useRef(0);
  const escapeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHeight = useRef(COMMAND_BASE_HEIGHT);

  const companionState = useAppStore(state => state.companionState);
  const tree = useAppStore(state => state.browserTree);
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const refreshBrowser = useAppStore(state => state.refreshBrowser);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);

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
    input.current?.focus();
    const unsubscribe = getDesktopApi().onCompanionEvent(event => {
      if (event.kind === 'summon') input.current?.focus();
      else if (event.kind === 'escape-hint' && event.mode === 'command') armEscapeHint();
    });
    return () => {
      unsubscribe();
      if (escapeTimer.current) clearTimeout(escapeTimer.current);
    };
  }, []);

  const updateDirty = (text: string, nextTarget: BrowserTarget | undefined) => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(text.length || nextTarget) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  };

  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(draft.length || target) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, []);

  useEffect(() => {
    const newlineCount = draft ? draft.split('\n').length : 1;
    const hasOverflowText = Boolean(draft.length && input.current && input.current.scrollHeight > input.current.clientHeight + 4);
    const extraLines = Math.max(0, newlineCount - 2) * 20 + (hasOverflowText ? 24 : 0);
    const extraChrome = (error ? 36 : 0) + (escapeHint ? 20 : 0) + (attachedTask ? 26 : 0) + (staleTarget ? 22 : 0);
    const nextHeight = Math.max(COMMAND_BASE_HEIGHT, Math.min(COMMAND_MAX_HEIGHT, COMMAND_BASE_HEIGHT + extraLines + extraChrome));
    if (Math.abs(nextHeight - lastHeight.current) < 8) return;
    lastHeight.current = nextHeight;
    void getDesktopApi().resizeCompanion?.({ width: 560, height: nextHeight }).catch(() => {});
  }, [draft, error, escapeHint, attachedTask, staleTarget]);

  const submit = async () => {
    const text = draft.trim();
    if (!text || submitting) return;
    if (staleTarget) {
      setError({ message: '原附加网页已关闭，请重新选择或移除网页。', settings: false });
      return;
    }
    setSubmitting(true); setError(null);
    const api = getDesktopApi();
    request.current ??= { operationId: crypto.randomUUID(), requestId: crypto.randomUUID() };
    const current = request.current;
    try {
      if (attachedTask) {
        if (attachedTask.status === 'paused') {
          await api.interveneTask({ taskId: attachedTask.id, text, requestId: current.requestId, ...(target ? { target } : {}) });
        } else {
          await api.sendTaskMessage({ taskId: attachedTask.id, text, requestId: current.requestId, ...(target ? { target } : {}) });
        }
        await api.setCompanionDraftDirty({ dirty: false });
        await refreshWorkspace();
        await refreshTask(attachedTask.id);
        await api.setCompanionMode({ mode: 'bubble', focus: false });
        setDraft(''); setTarget(undefined); setAttachedTaskId(null); request.current = null;
        return;
      }
      if (!current.taskId) current.taskId = (await api.createTask({ title: text.slice(0, 60) || 'WALLA 新任务', operationId: current.operationId })).id;
      await api.sendTaskMessage({ taskId: current.taskId, text, requestId: current.requestId, ...(target ? { target } : {}) });
      await api.setCompanionDraftDirty({ dirty: false });
      await refreshWorkspace();
      await api.setCompanionMode({ mode: 'bubble', focus: false });
      setDraft(''); setTarget(undefined); request.current = null;
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || target) }).catch(() => {});
      const failure = formatUiError(caught);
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
    if (draft.length > 0 || target) {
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
    <section className="companion-card command-bar" aria-label="WALLA 投喂口" onKeyDown={onSectionKeyDown}>
      <header className="command-header">
        <div className="command-brand-group">
          <strong>WALLA</strong>
          <button
            type="button"
            className={`command-model${unconfigured ? ' is-warning' : ''}`}
            onClick={() => void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'model-usage' })}
          >
            {unconfigured && <AlertTriangle size={12} strokeWidth={1.6} aria-hidden="true" />}
            <span>{agent?.settings.agent.model || '尚未配置模型'}</span>
          </button>
        </div>
        <div className="command-header-actions">
          <button
            type="button"
            className="companion-btn companion-btn-ghost companion-btn-sm"
            onClick={() => void (async () => {
              const hasHandoff = Boolean(draft.trim() || (target && !staleTarget));
              try {
                await getDesktopApi().openMainWindow({
                  view: 'workbench',
                  ...(attachedTask ? { taskId: attachedTask.id } : {}),
                  ...(hasHandoff
                    ? {
                      handoff: {
                        text: draft,
                        taskId: attachedTask?.id ?? null,
                        ...(target && !staleTarget ? { target } : {}),
                      },
                    }
                    : {}),
                });
                if (hasHandoff) {
                  setDraft('');
                  setTarget(undefined);
                  request.current = null;
                  void getDesktopApi().setCompanionDraftDirty({ dirty: false }).catch(() => {});
                }
              } catch (caught) {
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
          <Select.Root
            disabled={submitting}
            value={attachedTask?.id ?? NEW_TASK_VALUE}
            onValueChange={value => {
              const nextId = value === NEW_TASK_VALUE ? null : value;
              setAttachedTaskId(nextId);
              request.current = null;
            }}
          >
            <Select.Trigger className="command-select-trigger command-task-trigger" aria-label="发送目标">
              <Select.Value />
              <Select.Icon className="command-select-chevron">
                <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
              </Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Content className="companion-select-content" position="popper" sideOffset={4}>
                <Select.Viewport className="companion-select-viewport">
                  <Select.Item className="companion-select-item" value={NEW_TASK_VALUE}>
                    <Select.ItemIndicator className="companion-select-check">
                      <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                    </Select.ItemIndicator>
                    <Select.ItemText>新建任务</Select.ItemText>
                  </Select.Item>
                  {recentTasks.map(item => (
                    <Select.Item className="companion-select-item" key={item.id} value={item.id}>
                      <Select.ItemIndicator className="companion-select-check">
                        <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                      </Select.ItemIndicator>
                      <Select.ItemText>{`追问：${item.title}`}</Select.ItemText>
                    </Select.Item>
                  ))}
                </Select.Viewport>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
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

      <div className="command-context">
        {tabs.length > 0 ? (
          <>
            <span className="command-context-label">
              <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>网页</span>
            </span>
            <Select.Root
              disabled={submitting}
              value={selectValue}
              onValueChange={value => {
                const next = value === NO_TAB_VALUE
                  ? undefined
                  : tabs.find(item => JSON.stringify(item.target) === value)?.target;
                setTarget(next); request.current = null; updateDirty(draft, next);
              }}
            >
              <Select.Trigger className="command-select-trigger" aria-label="网页标签">
                <Select.Value />
                <Select.Icon className="command-select-chevron">
                  <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                </Select.Icon>
              </Select.Trigger>
              <Select.Portal>
                <Select.Content className="companion-select-content" position="popper" sideOffset={4}>
                  <Select.Viewport className="companion-select-viewport">
                    <Select.Item className="companion-select-item" value={NO_TAB_VALUE}>
                      <Select.ItemIndicator className="companion-select-check">
                        <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                      </Select.ItemIndicator>
                      <Select.ItemText>不附加网页</Select.ItemText>
                    </Select.Item>
                    {tabs.map(item => {
                      const serialized = JSON.stringify(item.target);
                      return (
                        <Select.Item className="companion-select-item" key={serialized} value={serialized}>
                          <Select.ItemIndicator className="companion-select-check">
                            <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                          </Select.ItemIndicator>
                          <Select.ItemText>{item.label}</Select.ItemText>
                        </Select.Item>
                      );
                    })}
                  </Select.Viewport>
                </Select.Content>
              </Select.Portal>
            </Select.Root>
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
          request.current = null;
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
          className="companion-btn companion-btn-primary"
          disabled={submitting || !draft.trim()}
          onClick={() => void submit()}
        >
          <Send size={13} strokeWidth={1.7} aria-hidden="true" />
          <span>{submitting ? '正在发送' : attachedTask ? '继续追问' : '交给 WALLA'}</span>
        </button>
      </footer>
    </section>
  );
}
