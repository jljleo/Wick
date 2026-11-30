import { useState, type RefObject } from 'react';
import * as Select from '@radix-ui/react-select';
import type { BrowserTarget } from '../../electron/contract.ts';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';

export type ComposerDraft = { text: string; target?: BrowserTarget };
export type PendingSubmission = { requestId: string; text: string; kind: 'message' | 'intervention'; messageBaseline: number; target?: BrowserTarget };

export function TaskComposer({ task, detail, onSelectTask, draft, onDraftChange, submissions }: {
  task: TaskSummary; detail: TaskDetail; onSelectTask: (id: string | null) => void;
  draft: ComposerDraft; onDraftChange: (draft: ComposerDraft) => void; submissions: RefObject<Record<string, PendingSubmission | undefined>>;
}) {
  const tree = useAppStore(state => state.browserTree);
  const tasks = useAppStore(state => state.workspace?.tasks ?? []);
  const homeTaskId = useAppStore(state => state.companionState?.homeTaskId ?? null);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const paused = task.status === 'paused';
  const needsReview = needsBrowserOutcomeReview(task);
  const blocked = Boolean(task.archivedAt) || needsReview || task.pending.length > 0;
  const limit = paused ? 4000 : 20000;
  const choices = tree?.browsers.flatMap(browser => browser.tabs.map(tab => ({ target: { browserId: browser.browserId, tabId: tab.tabId }, label: `${browser.browserName} · ${tab.title || tab.url}` }))) ?? [];
  const update = (next: ComposerDraft) => { onDraftChange(next); delete submissions.current[task.id]; setNotice(''); setBusyTaskId(null); };
  const refresh = async () => { await refreshWorkspace(); await refreshTask(task.id); };
  const control = async (action: () => Promise<unknown>) => {
    setBusy(true); setNotice('');
    try { await action(); await refresh(); } catch (error) { setNotice(formatUiError(error).message); }
    finally { setBusy(false); }
  };
  const send = async () => {
    const text = draft.text.trim();
    if (busy || blocked || task.status === 'running' || !text) return;
    if (text.length > limit) { setNotice(`内容不能超过 ${limit} 字。`); return; }
    const kind = paused ? 'intervention' : 'message';
    const pending = submissions.current[task.id] ?? { requestId: crypto.randomUUID(), text, kind, messageBaseline: detail.messageCursor, ...(draft.target ? { target: draft.target } : {}) };
    if (pending.kind !== kind) { setNotice('任务状态已变化，请核对上次提交后再继续。'); return; }
    submissions.current[task.id] = pending;
    let committed = false;
    setBusy(true); setNotice(''); setBusyTaskId(null);
    try {
      const input = { taskId: task.id, text: pending.text, requestId: pending.requestId, ...(pending.target ? { target: pending.target } : {}) };
      if (kind === 'intervention') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      committed = true;
      onDraftChange({ text: '' }); delete submissions.current[task.id];
      await refresh();
    } catch (error) {
      const failure = formatUiError(error);
      if (committed) setNotice('消息已发送，但刷新失败，请稍后重试。');
      else if (failure.code === 'INTERNAL_ERROR' || failure.code === null) {
        try {
          const result = await getDesktopApi().getTaskSubmission({ taskId: task.id, sessionId: task.primarySessionId,
            requestId: pending.requestId, kind: pending.kind, text: pending.text, messageBaseline: pending.messageBaseline });
          if (result === 'applied') {
            onDraftChange({ text: '' }); delete submissions.current[task.id];
            try { await refresh(); } catch { setNotice('消息已发送，但刷新失败，请稍后重试。'); }
          }
          else setNotice(result === 'not-applied' ? '发送未生效，草稿已保留，可手动重试。' : '暂时无法确认发送结果，草稿已保留，请核对后手动重试。');
        } catch { setNotice('暂时无法确认发送结果，草稿已保留，请核对后手动重试。'); }
      } else if (failure.code === 'GOALLEAD_409') {
        const active = tasks.find(item => item.id !== task.id && item.id !== homeTaskId && (item.status === 'running' || item.status === 'waiting'));
        setBusyTaskId(active?.id ?? null);
        setNotice(active ? `“${active.title}”正在执行，请稍后重试。` : failure.message);
      } else setNotice(failure.message);
    } finally { setBusy(false); }
  };
  return <div className="task-composer">
    <div className="composer-context"><span>网页标签</span><Select.Root disabled={busy} value={draft.target ? JSON.stringify(draft.target) : '__none__'} onValueChange={value => update({ ...draft, target: choices.find(item => JSON.stringify(item.target) === value)?.target })}><Select.Trigger aria-label="任务网页标签" className="composer-select"><Select.Value /></Select.Trigger><Select.Portal><Select.Content className="composer-select-menu" position="popper"><Select.Viewport><Select.Item value="__none__"><Select.ItemText>不附加网页</Select.ItemText></Select.Item>{choices.map(item => <Select.Item key={JSON.stringify(item.target)} value={JSON.stringify(item.target)}><Select.ItemText>{item.label}</Select.ItemText></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root>{draft.target && <button type="button" onClick={() => void control(() => getDesktopApi().focusBrowserTab(draft.target!))}>定位标签页</button>}</div>
    <textarea aria-label="任务消息" placeholder={paused ? '输入介入指令…' : '告诉 WALLA 要做什么…'} value={draft.text} disabled={busy || blocked} onChange={event => update({ ...draft, text: event.target.value })}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
    {task.archivedAt ? <p>恢复归档后可继续</p> : needsReview ? <p>请先确认上方浏览器结果</p> : task.pending.length > 0 ? <p>请先处理上方待办。</p> : paused ? <p>任务已暂停，可发送介入指令。</p> : null}
    {notice && <p role="alert" className="workbench-error">{notice} {busyTaskId && <button type="button" onClick={() => onSelectTask(busyTaskId)}>查看正在执行的任务</button>}</p>}
    <div className="composer-actions"><span>{draft.text.length} / {limit}</span>{task.status === 'running' ? <>
      <button type="button" disabled={busy} onClick={() => void control(() => getDesktopApi().pauseTask({ taskId: task.id }))}>暂停</button>
      <button type="button" disabled={busy} onClick={() => void control(() => getDesktopApi().cancelTask({ taskId: task.id }))}>停止</button>
    </> : <button type="button" className="workbench-primary" disabled={busy || blocked || !draft.text.trim()} onClick={() => void send()}>{paused ? '发送介入指令' : '发送'}</button>}</div>
  </div>;
}
