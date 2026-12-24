import { WickMark } from './WickMark.tsx';
import type { JSX } from 'react';
import { Layout, Mic } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

export interface IslandHoverPeekProps {
  onOpenChat: () => void;
  onOpenTasks: () => void;
  onOpenWorkbench: () => void;
  onError: (message: string) => void;
}

export function IslandHoverPeek({
  onOpenChat,
  onOpenTasks,
  onOpenWorkbench,
  onError,
}: IslandHoverPeekProps): JSX.Element {
  return (
    <div className="island-hover-actions" aria-label="灵动岛快捷入口">
      <button type="button" className="island-hover-ask" aria-label="文字输入" onClick={onOpenChat}>
        <WickMark />问问 Wick…
      </button>
      <button
        type="button"
        className="island-slot-button"
        aria-label="语音输入"
        title="语音输入"
        onClick={() => void getDesktopApi()
          .startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' })
          .catch(caught => onError(formatUiError(caught).message))}
      >
        <Mic size={16} aria-hidden="true" />
      </button>
      <button type="button" className="island-slot-button island-hover-tasks" aria-label="任务概览" onClick={onOpenTasks}>
        任务
      </button>
      <button type="button" className="island-slot-button" aria-label="打开工作台" title="打开工作台" onClick={onOpenWorkbench}>
        <Layout size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
