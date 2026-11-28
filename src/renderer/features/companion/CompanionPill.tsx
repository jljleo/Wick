import type { CompanionHotkey } from '../../../electron/contract.ts';
import type { TaskSummary } from '../../../storage/workspace-contract.ts';
import { AppIcon, ChevronUp, Layers, Plus } from '../../components/ui/icon.tsx';
import { isBrowserOutcomeBlocked, isTaskActive } from '../tasks/task-message-gate.ts';

export type PillTone = 'idle' | 'active' | 'warning' | 'success' | 'danger' | 'neutral';

function formatHotkeyHint(hotkey: CompanionHotkey): string {
  if (hotkey === 'disabled') return '';
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(`${navigator.platform} ${navigator.userAgent}`);
  if (!isMac) return hotkey;
  return hotkey
    .replace('CommandOrControl+Shift+', '⌘⇧')
    .replace('Alt+Shift+', '⌥⇧')
    .replace('Alt+Space', '⌥Space');
}

function resolvePillStatus(
  task: TaskSummary | null,
  stepCount: number,
  pendingPairingsCount: number,
): { tone: PillTone; label: string; isIdle: boolean } {
  if (pendingPairingsCount > 0) {
    return { tone: 'warning', label: '待授权浏览器', isIdle: false };
  }
  if (task && task.pending.length > 0) {
    return { tone: 'warning', label: '需要你确认', isIdle: false };
  }
  const browserOutcomeBlocked = isBrowserOutcomeBlocked(task);
  if (task && (task.failure || browserOutcomeBlocked)) {
    return {
      tone: 'danger',
      label: browserOutcomeBlocked ? '待核对结果' : '执行需要处理',
      isIdle: false,
    };
  }
  if (task && isTaskActive(task)) {
    return {
      tone: 'active',
      label: stepCount > 0 ? `进行中 · ${stepCount} 步` : '进行中',
      isIdle: false,
    };
  }
  if (task && task.status === 'succeeded') {
    return { tone: 'success', label: '已完成 · 点击查看', isIdle: false };
  }
  if (task && task.paused) {
    return { tone: 'neutral', label: '已暂停 · 点击继续', isIdle: false };
  }
  return { tone: 'idle', label: 'CodeLead', isIdle: true };
}

/** Ultra-light floating bottom pill (260x48) with draggable handle and non-focus-stealing status reminders. */
export function CompanionPill({
  task,
  stepCount,
  pendingPairingsCount = 0,
  hotkey,
  hotkeyConflict = false,
  onOpenCommand,
  onExpand,
}: {
  task: TaskSummary | null;
  stepCount: number;
  pendingPairingsCount?: number;
  hotkey: CompanionHotkey;
  hotkeyConflict?: boolean;
  onOpenCommand: () => void;
  onExpand: () => void;
}) {
  const { tone, label, isIdle } = resolvePillStatus(task, stepCount, pendingPairingsCount);
  const hotkeyHint = formatHotkeyHint(hotkey);

  return (
    <section
      id="companion-pill"
      className={`companion-pill companion-pill--${tone}`}
      data-tone={tone}
      aria-label="CodeLead 悬浮胶囊"
    >
      <span className="companion-pill__drag" title="拖动调整悬浮位置" aria-hidden="true">
        <AppIcon icon={Layers} />
      </span>

      <button
        id="companion-pill-main"
        type="button"
        className="companion-pill__main"
        aria-label={isIdle ? `打开快速命令栏：${label}` : `展开任务卡片：${label}`}
        onClick={isIdle ? onOpenCommand : onExpand}
      >
        <span className="companion-pill__dot" aria-hidden="true" />
        <span className="companion-pill__label">{label}</span>
        {isIdle && hotkeyConflict ? (
          <span className="companion-pill__conflict">热键冲突</span>
        ) : isIdle && hotkeyHint ? (
          <kbd className="companion-pill__hotkey">{hotkeyHint}</kbd>
        ) : null}
      </button>

      {isIdle ? (
        <button
          id="companion-pill-expand"
          type="button"
          className="companion-pill__toggle"
          aria-label="展开工作区"
          title="展开工作区"
          onClick={onExpand}
        >
          <AppIcon icon={ChevronUp} />
        </button>
      ) : (
        <button
          id="companion-pill-command"
          type="button"
          className="companion-pill__toggle"
          aria-label="快速新建指令"
          title="快速新建指令"
          onClick={onOpenCommand}
        >
          <AppIcon icon={Plus} />
        </button>
      )}
    </section>
  );
}
