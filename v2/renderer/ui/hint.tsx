import type { ReactElement } from 'react';
import { Tooltip } from '@base-ui/react/tooltip';

export function Hint({ text, children, side = 'top' }: {
  text?: string; children: ReactElement; side?: 'top' | 'left';
}) {
  return <Tooltip.Root disabled={!text} disableHoverablePopup>
    <Tooltip.Trigger render={children} />
    <Tooltip.Portal>
      <Tooltip.Positioner className="tooltip-positioner" side={side} sideOffset={6}>
        <Tooltip.Popup className="tooltip" role="tooltip">{text}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
