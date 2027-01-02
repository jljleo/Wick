import type { ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

export function prepaintIsland(island: HTMLElement, artwork: ReactElement) {
  let remove: (() => void) | undefined;
  const idle = window.requestIdleCallback(() => {
    if (document.hidden || !island.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    const { left, right, top, bottom } = island.getBoundingClientRect();
    const center = window.innerWidth / 2;
    const coverHalfWidth = 44, coverTop = 12, coverBottom = 31;
    if (left > center - coverHalfWidth || right < center + coverHalfWidth ||
      top > coverTop || bottom < coverBottom) return;

    const layer = document.createElement('div');
    layer.className = 'island-prepaint';
    layer.setAttribute('inert', '');
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
    const root = createRoot(layer);
    flushSync(() => root.render(<>
      {artwork}
      <div>{Array.from({ length: 6 }, (_, i) => <div key={i}>Wick 测试文字 123</div>)}</div>
    </>));
    const timer = window.setTimeout(cancel, 330);
    remove = () => {
      window.clearTimeout(timer);
      root.unmount();
      layer.remove();
    };
  });
  function cancel() {
    window.cancelIdleCallback(idle);
    remove?.();
    remove = undefined;
  }
  return cancel;
}
