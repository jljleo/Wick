import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { Tooltip } from '@base-ui/react/tooltip';

export function Hint({ text, children, side = 'top' }: {
  text?: string; children: ReactElement; side?: 'top' | 'left';
}) {
  const actions = useRef<Tooltip.Root.Actions>(null);
  const [hovered, setHovered] = useState<Element>();
  useLayoutEffect(() => {
    if (!hovered) return;
    const close = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(hovered)) actions.current?.close();
    };
    const doc = hovered.ownerDocument;
    doc.addEventListener('scroll', close, true);
    return () => doc.removeEventListener('scroll', close, true);
  }, [hovered]);
  return <Tooltip.Root disabled={!text} disableHoverablePopup actionsRef={actions}
    onOpenChange={(open, { reason, trigger }) => setHovered(open && reason === 'trigger-hover' ? trigger : undefined)}>
    <Tooltip.Trigger render={children} />
    <Tooltip.Portal>
      <Tooltip.Positioner className="tooltip-positioner" side={side} sideOffset={6}>
        <Tooltip.Popup className="tooltip" role="tooltip">{text}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
