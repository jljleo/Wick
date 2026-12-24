import { useEffect, useRef, useState, type JSX } from 'react';
import { Check, Copy, Layout, Send, X } from 'reicon-react';
import { useCopyFeedback } from '../hooks/use-copy-feedback.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';
import { MaterialButton } from './MaterialButton.tsx';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import { VoiceInputButton } from './VoiceInputButton.tsx';
import { acceptReplyTab, FollowUpSuggestions, latestAnswer, splitSuggestions } from './TaskReply.tsx';
import { formatRelativeTime } from '../lib/format-time.ts';
import { getTaskStatusMeta } from './ai-elements/task-status.ts';
import { Badge } from './ui/badge.tsx';
import { Button } from './ui/button.tsx';
import { Input } from './ui/input.tsx';
import { ArtifactGallery } from '../workbench/ArtifactGallery.tsx';

export interface QuickLookViewProps {
  taskId: string;
  onClose: () => void;
  onOpenInWorkbench?: (taskId: string) => void;
  onDraftDirtyChange?: (dirty: boolean) => void;
  showCloseButton?: boolean;
  showVoiceInput?: boolean;
}

export function QuickLookView({
  taskId,
  onClose,
  onOpenInWorkbench,
  onDraftDirtyChange,
  showCloseButton = true,
  showVoiceInput = false,
}: QuickLookViewProps): JSX.Element {
  const task = useAppStore(state => state.workspace?.tasks.find(item => item.id === taskId));
  const detail = useAppStore(state => state.taskDetails[taskId]);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { copied, copy: copySummary, reset: resetCopy } = useCopyFeedback();
  const requestId = useRef<string | null>(null);
  const dirtyCallback = useRef(onDraftDirtyChange);
  dirtyCallback.current = onDraftDirtyChange;

  useEffect(() => {
    setDraft('');
    resetCopy();
    setError('');
    requestId.current = null;
    dirtyCallback.current?.(false);
  }, [taskId, resetCopy]);

  useEffect(() => {
    let active = true;
    void refreshTask(taskId).catch(caught => {
      if (active) setError(formatUiError(caught).message);
    });
    return () => {
      active = false;
    };
  }, [taskId, refreshTask]);

  const promptQuestion = task?.latestRun?.text ?? detail?.messages.findLast(message => message.role === 'user')?.text;
  const answer = latestAnswer(task, detail);
  const statusMeta = task ? getTaskStatusMeta(task) : null;
  const reviewNeeded = Boolean(task && needsBrowserOutcomeReview(task));
  const pendingCount = task?.pending.length ?? 0;
  const blockedReason = !task
    ? '任务不可用，无法继续追问。'
    : task.archivedAt
      ? '任务已归档，恢复后可继续追问。'
      : reviewNeeded
        ? '浏览器执行结果待核对，请先核对后再继续。'
        : pendingCount > 0
          ? '当前有待确认事项，处理后可继续追问。'
          : task.status === 'running'
            ? '任务正在执行中，请等待本轮完成。'
            : '';
  const blocked = Boolean(blockedReason);
  const report = answer && task?.status === 'succeeded' && !blocked ? splitSuggestions(answer.text) : null;
  const candidate = !draft && !busy ? report?.suggestions[0] : undefined;
  const reply = report?.body ?? answer?.text ?? task?.action ?? '';

  // 暂停中的任务只接受 4,000 字干预，运行中的追问上限 20,000 字。
  const limit = task?.status === 'paused' ? 4000 : 20000;

  const updateDraft = (value: string) => {
    setDraft(value);
    requestId.current = null;
    onDraftDirtyChange?.(Boolean(value));
  };
  const choose = (text: string) => {
    updateDraft(text);
    inputRef.current?.focus();
  };

  const send = async () => {
    const text = draft.trim();
    if (!task || !text || blocked || busy) return;
    if (text.length > limit) {
      setError(`内容不能超过 ${limit} 字。`);
      return;
    }
    const id = requestId.current ?? crypto.randomUUID();
    requestId.current = id;
    setBusy(true);
    setError('');
    try {
      const input = { taskId, text, requestId: id };
      if (task.status === 'paused') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      updateDraft('');
      await Promise.all([refreshWorkspace(), refreshTask(taskId)]);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="quick-look flex h-full min-h-0 flex-col bg-[var(--bg-card)] text-[var(--text-primary)]"
      data-reading={reply.length > 100 || Boolean(report?.suggestions.length) || undefined}
      aria-label="任务预览"
    >
      <header className="quick-look-header flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/55 px-5 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <h2 className="m-0 truncate text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
            {task?.title ?? '任务不可用'}
          </h2>
          {statusMeta && <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>}
          {answer && <time className="quick-look-time shrink-0 text-xs text-[var(--text-muted)]" dateTime={answer.at}>{formatRelativeTime(answer.at)}</time>}
        </div>
        <div className="quick-look-actions flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!reply}
            onClick={() =>
              void copySummary(reply).then(ok => {
                if (!ok) setError('复制失败，请重试。');
              })
            }
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            <span>{copied ? '已复制' : '复制回答'}</span>
          </Button>
          {onOpenInWorkbench && (
            <Button type="button" variant="secondary" size="sm" onClick={() => onOpenInWorkbench(taskId)}>
              <Layout size={13} aria-hidden="true" />
              <span>在工作台展开</span>
            </Button>
          )}
          {showCloseButton && (
            <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label="关闭预览">
              <X size={14} aria-hidden="true" />
            </Button>
          )}
        </div>
      </header>

      {(promptQuestion || task?.error || blockedReason) && (
        <div className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 px-5 py-2.5 text-[12px]">
          {promptQuestion && (promptQuestion.length > 64 || promptQuestion.includes('\n') ? (
            <details key={task?.latestRun?.id ?? taskId} className="text-[var(--text-secondary)]">
              <summary className="cursor-pointer font-medium">原始指令</summary>
              <p className="mt-1 mb-0 max-h-[18vh] overflow-y-auto break-words whitespace-pre-wrap select-text">{promptQuestion}</p>
            </details>
          ) : (
            <div className="flex items-start gap-2">
              <strong className="shrink-0 font-medium text-[var(--text-muted)]">指令</strong>
              <p className="m-0 min-w-0 break-words text-[var(--text-secondary)]">{promptQuestion}</p>
            </div>
          ))}
          {task?.error && (
            <div className="flex items-start gap-2 text-[var(--status-red)]">
              <strong className="shrink-0 font-medium">错误</strong>
              <p className="m-0 min-w-0 break-words">{task.error}</p>
            </div>
          )}
          {blockedReason && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--accent-text)]" data-testid="quick-look-blocked-reason">
              <span className="min-w-0 break-words">{blockedReason}</span>
              {onOpenInWorkbench && (reviewNeeded || pendingCount > 0) && (
                <Button type="button" variant="secondary" size="xs" onClick={() => onOpenInWorkbench(taskId)}>
                  去处理
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div key={taskId} className="quick-look-body min-h-0 flex-1 overflow-y-auto px-5 pt-3.5 pb-6">
        {reply ? (
          <SafeMarkdown content={reply} />
        ) : (
          <p className="m-0 text-[14px] text-[var(--text-secondary)]">暂时没有可预览的内容。</p>
        )}
        {answer?.text && <MaterialButton source={{ kind: 'message', taskId, messageId: answer.id }} />}
        {detail && <ArtifactGallery detail={detail} />}
      </div>

      {candidate && report && <FollowUpSuggestions items={report.suggestions} onChoose={choose} />}

      {error && (
        <p role="alert" className="mx-5 mb-2 rounded-lg bg-[var(--danger-soft)] px-3 py-1.5 text-[12px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <form
        className="quick-look-composer flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/65 px-5 py-3"
        onSubmit={event => {
          event.preventDefault();
          void send();
        }}
      >
        {showVoiceInput && (
          <VoiceInputButton target={{ kind: 'task', taskId }} disabled={busy || blocked || Boolean(draft)} className="max-w-[36%] shrink-0" />
        )}
        <Input
          ref={inputRef}
          aria-label="继续微调"
          aria-keyshortcuts={candidate ? 'Tab' : undefined}
          placeholder="继续追问…"
          value={draft}
          maxLength={limit}
          disabled={busy || blocked}
          onChange={event => updateDraft(event.target.value)}
          onKeyDown={event => acceptReplyTab(event, candidate, choose)}
          className="h-9 flex-1"
        />
        <Button variant="primary" size="md" type="submit" disabled={busy || blocked || !draft.trim()} className="h-9 px-3.5">
          <Send size={13} aria-hidden="true" />
          <span>发送</span>
        </Button>
      </form>
    </section>
  );
}
