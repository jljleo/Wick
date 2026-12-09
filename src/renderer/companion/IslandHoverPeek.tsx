import type { JSX } from 'react';
import { Mic } from 'reicon-react';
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
      <span className="island-glow-dot" aria-hidden="true" />
      <button type="button" className="island-hover-action" onClick={onOpenChat}>文字输入</button>
      <button type="button" className="island-hover-action" onClick={onOpenTasks}>任务概览</button>
      <button type="button" className="island-hover-action" onClick={onOpenWorkbench}>打开工作台</button>
      <button
        type="button"
        className="island-hover-action island-hover-voice"
        aria-label="语音输入"
        title="语音输入"
        onClick={() => void getDesktopApi()
          .startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' })
          .catch(caught => onError(formatUiError(caught).message))}
      >
        <Mic size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
