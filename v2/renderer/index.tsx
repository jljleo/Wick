import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChevronUp } from 'reicon-react';
import { WickMark } from '../../src/renderer/companion/WickMark.tsx';
import { nextMode, type IslandBridge, type Mode, type Point } from '../core/island.ts';
import './island.css';

declare global { interface Window { island: IslandBridge } }

flushSync(() => createRoot(document.getElementById('root')!).render(
  <main aria-label="Wick 灵动岛" data-mode="idle">
    <button id="trigger" aria-label="展开 Wick"><WickMark /></button>
    <section inert>
      <header>Wick <small>V2 预览</small>
        <button id="collapse" aria-label="收起 Wick" title="收起 (Esc)"><ChevronUp size={19} /></button>
      </header>
      <div className="mark"><WickMark /></div>
      <input aria-label="本地草稿" autoComplete="off" spellCheck={false} placeholder="写下草稿…" />
    </section>
  </main>,
));

const island = document.querySelector('main')!;
const content = document.querySelector('section')!;
const input = document.querySelector('input')!;
const trigger = document.querySelector<HTMLButtonElement>('#trigger')!;
let mode: Mode = 'idle';
let point: Point = null;
let hit = false;
let leaveTimer: number | undefined;

function transition(action: Parameters<typeof nextMode>[1]) {
  mode = nextMode(mode, action);
  const open = mode === 'hover' || mode === 'pinned';
  island.dataset.mode = mode;
  content.inert = !open;
  trigger.hidden = open;
}

function checkPointer() {
  const inside = !!point && island.contains(document.elementFromPoint(point.x, point.y));
  if (inside === hit) return;
  hit = inside;
  window.island.hit(hit);
  clearTimeout(leaveTimer);
  if (hit) transition('enter');
  else if (mode === 'suppressed') transition('leave');
  else leaveTimer = window.setTimeout(() => transition('leave'), 125);
}

function dismiss() {
  transition('dismiss');
  if (!hit) transition('leave');
  input.blur();
  if (document.hasFocus()) window.island.release();
}

island.addEventListener('click', event => {
  if ((event.target as Element).closest('#collapse')) return dismiss();
  transition('pin');
  input.focus();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing) dismiss();
});
window.addEventListener('blur', dismiss);
new ResizeObserver(checkPointer).observe(island);
window.island.subscribe(layout => {
  island.dataset.form = layout.notch ? 'notch' : 'pill';
  island.style.setProperty('--rest', layout.width + 'px');
  island.style.setProperty('--safe', layout.height + 'px');
}, value => {
  point = value;
  checkPointer();
});
