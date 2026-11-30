import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import * as Select from '@radix-ui/react-select';
import { AlertTriangle, Check, ChevronDown, Expand, Globe, Refresh, Send, X } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';

const NO_TAB_VALUE = '__none__';

type Props = {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  target: BrowserTarget | undefined;
  setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
  request: RefObject<{ operationId: string; requestId: string; taskId?: string } | null>;
};

export function CommandBar({ draft, setDraft, target, setTarget, request }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<{ message: string; settings: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const tree = useAppStore(state => state.browserTree);
  const agent = useAppStore(state => state.agentState);
  const tasks = useAppStore(state => state.workspace?.tasks);
  const refreshBrowser = useAppStore(state => state.refreshBrowser);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const tabs = tree?.browsers.flatMap(browser =>
    browser.tabs.map(tab => ({ target: { browserId: browser.browserId, tabId: tab.tabId }, label: `${browser.browserName} · ${tab.title || tab.url}` })),
  ) ?? [];

  useEffect(() => {
    input.current?.focus();
    return getDesktopApi().onCompanionEvent(event => { if (event.kind === 'summon') input.current?.focus(); });
  }, []);

  const updateDirty = (text: string, nextTarget: BrowserTarget | undefined) => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(text.length || nextTarget) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  };

  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: Boolean(draft.length || target) })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, []);

  const submit = async () => {
    const text = draft.trim();
    if (!text || submitting) return;
    setSubmitting(true); setError(null);
    const api = getDesktopApi();
    request.current ??= { operationId: crypto.randomUUID(), requestId: crypto.randomUUID() };
    const current = request.current;
    try {
      if (!current.taskId) current.taskId = (await api.createTask({ title: text.slice(0, 60) || 'WALLA 新任务', operationId: current.operationId })).id;
      await api.sendTaskMessage({ taskId: current.taskId, text, requestId: current.requestId, ...(target ? { target } : {}) });
      await api.setCompanionDraftDirty({ dirty: false });
      await refreshWorkspace();
      await api.setCompanionMode({ mode: 'bubble', focus: false });
      setDraft(''); setTarget(undefined); request.current = null;
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || target) }).catch(() => {});
      const failure = formatUiError(caught);
      const settings = !agent?.available || !agent.settings.agent.provider;
      const busy = !settings && failure.code === 'GOALLEAD_409' && tasks?.some(task => task.status === 'running' || task.status === 'waiting');
      setError({ message: busy ? '已有任务正在执行，请在工作台查看。' : failure.message, settings });
    } finally { setSubmitting(false); }
  };

  const unconfigured = !agent?.available || !agent.settings.agent.provider;
  const selectValue = target ? JSON.stringify(target) : NO_TAB_VALUE;

  return (
    <section className="companion-card command-bar" aria-label="WALLA 投喂口">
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
            onClick={() => void getDesktopApi().openMainWindow({ view: 'workbench' })}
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

      <textarea
        ref={input}
        data-testid="companion-command-input"
        aria-label="告诉 WALLA 要做什么"
        disabled={submitting}
        placeholder="告诉 WALLA 要做什么…"
        maxLength={20000}
        value={draft}
        onChange={event => { const value = event.target.value; setDraft(value); request.current = null; updateDirty(value, target); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
        }}
      />

      {error ? (
        <div className="command-error" role="alert">
          <span>{error.message}</span>
          <button
            type="button"
            className="companion-btn companion-btn-secondary companion-btn-sm"
            onClick={() => void getDesktopApi().openMainWindow(error.settings ? { view: 'settings', settingsSection: 'model-usage' } : { view: 'workbench' })}
          >
            {error.settings ? '配置模型' : '打开工作台'}
          </button>
        </div>
      ) : (
        <footer>
          <span className="command-hint">Enter 发送 · Shift+Enter 换行</span>
          <button
            type="button"
            className="companion-btn companion-btn-primary"
            disabled={submitting || !draft.trim()}
            onClick={() => void submit()}
          >
            <Send size={13} strokeWidth={1.7} aria-hidden="true" />
            <span>{submitting ? '正在发送' : '交给 WALLA'}</span>
          </button>
        </footer>
      )}
    </section>
  );
}
