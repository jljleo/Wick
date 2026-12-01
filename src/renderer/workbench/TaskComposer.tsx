import { useEffect, useRef, useState, type RefObject } from 'react';
import { Globe, Pause, Send, Stop } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { PromptInput, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { Button } from '../components/ui/button.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';

export type ComposerDraft = { text: string; target?: BrowserTarget };
export type PendingSubmission = {
  requestId: string;
  text: string;
  kind: 'message' | 'intervention';
  messageBaseline: number;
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
  const busyTask = busyTaskId ? tasks.find(item => item.id === busyTaskId) : undefined;

  useEffect(() => {
    if (!blocked && !busy && task.status !== 'running') textareaRef.current?.focus();
  }, [task.id]);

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
    if (busy || blocked || task.status === 'running' || !text) return;
    if (staleTarget) {
      setNotice('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    if (text.length > limit) {
      setNotice(`内容不能超过 ${limit} 字。`);
      return;
    }
    const kind = paused ? 'intervention' : 'message';
    const pending = submissions.current[task.id] ?? {
      requestId: crypto.randomUUID(),
      text,
      kind,
      messageBaseline: detail.messageCursor,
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
      };
      if (kind === 'intervention') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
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
            messageBaseline: pending.messageBaseline,
          });
          if (result === 'applied') {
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
    <div className="task-composer shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-app)] px-6 py-3.5">
      <div className="mx-auto w-full max-w-[760px]">
        <PromptInput
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          <div className="composer-context mb-2 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <Globe size={13} aria-hidden="true" />
              <span>网页标签</span>
            </span>
            <AppSelect
              label="任务网页标签"
              disabled={busy}
              value={targetExists && draft.target ? JSON.stringify(draft.target) : ''}
              onChange={value =>
                update({
                  ...draft,
                  target: choices.find(item => JSON.stringify(item.target) === value)?.target,
                })
              }
              options={[
                { value: '', label: '不附加网页' },
                ...choices.map(item => ({ value: JSON.stringify(item.target), label: item.label })),
              ]}
              className="h-7 max-w-[340px] text-[12px]"
            />
            {draft.target && targetExists && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void control(() => getDesktopApi().focusBrowserTab(draft.target!))}
              >
                定位标签页
              </Button>
            )}
            {staleTarget && (
              <>
                <span className="text-[11.5px] text-[var(--accent-text)]">原附加网页已关闭</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => update({ ...draft, target: undefined })}
                >
                  移除网页
                </Button>
              </>
            )}
          </div>

          <textarea
            ref={textareaRef}
            aria-label="任务消息"
            placeholder={paused ? '输入介入指令…' : '告诉 WALLA 要做什么…'}
            value={draft.text}
            disabled={busy || blocked}
            onChange={event => update({ ...draft, text: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            className="w-full min-h-[72px] resize-none border-0 bg-transparent p-1 text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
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
                  variant="danger"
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
            <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
              {draft.text.length} / {limit}
            </span>
            <div className="flex items-center gap-2">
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
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => void control(() => getDesktopApi().cancelTask({ taskId: task.id }))}
                  >
                    <Stop size={12} aria-hidden="true" />
                    <span>停止</span>
                  </Button>
                </>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="workbench-primary"
                  disabled={busy || blocked || !draft.text.trim()}
                >
                  <Send size={13} aria-hidden="true" />
                  <span>{paused ? '发送介入指令' : '发送'}</span>
                </Button>
              )}
            </div>
          </PromptInputToolbar>
        </PromptInput>
      </div>
    </div>
  );
}
