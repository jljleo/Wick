import type { JSX } from 'react';

export interface IslandHoverPeekProps {
  onOpenChat: () => void;
  onOpenTasks: () => void;
  onOpenWorkbench: () => void;
}

export function IslandHoverPeek({
  onOpenChat,
  onOpenTasks,
  onOpenWorkbench,
}: IslandHoverPeekProps): JSX.Element {
  return (
    <div className="island-hover-actions" aria-label="灵动岛快捷入口">
      <span className="island-glow-dot" aria-hidden="true" />
      <button type="button" className="island-hover-action" onClick={onOpenChat}>文字输入</button>
      <button type="button" className="island-hover-action" onClick={onOpenTasks}>任务概览</button>
      <button type="button" className="island-hover-action" onClick={onOpenWorkbench}>打开工作台</button>
    </div>
  );
}
