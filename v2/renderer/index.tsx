import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChevronUp } from 'reicon-react';
import { nextMode, type IslandBridge, type Mode, type Point, type PrivacyRow } from '../core/island.ts';
import { PrivacyGuide } from './PrivacyGuide.tsx';
import './island.css';

declare global { interface Window { island: IslandBridge } }

const root = createRoot(document.getElementById('root')!);
let mode: Mode = 'idle';
let rows: readonly PrivacyRow[] | null | undefined;
let draft = '';
let revision = 0;
let checking = false;
const input = () => document.querySelector('input');

async function refresh() {
  const request = ++revision;
  const result = await window.island.permissions().catch(() => null);
  if (request !== revision) return;
  const unchanged = rows === result || (rows && result && rows.length === result.length &&
    rows.every((row, i) => row.id === result[i]?.id && row.status === result[i]?.status));
  if (!checking && unchanged) return;
  checking = false;
  const startup = rows === undefined;
  rows = result;
  if (startup && !ready() && mode !== 'suppressed') mode = 'pinned';
  renderIsland();
}

function ready() {
  return rows?.length === 3 && rows.every(row => row.status === 'granted');
}

function renderIsland() {
  const open = mode === 'hover' || mode === 'pinned';
  const active = ready();
  flushSync(() => root.render(
    <main aria-label="Wick 灵动岛" data-mode={mode} data-locked={!active}>
      <button id="trigger" aria-label="展开 Wick" hidden={open} />
      <section inert={!open || checking}>
        <button id="collapse" aria-label="收起 Wick" title="收起 (Esc)"><ChevronUp size={18} /></button>
        {active ? <>
          <header>Wick <small>V2 预览</small></header>
          <input aria-label="本地草稿" autoComplete="off" spellCheck={false} placeholder="写下草稿…"
            defaultValue={draft} onChange={event => { draft = event.currentTarget.value; }} />
        </> : <PrivacyGuide rows={rows} refresh={refresh} />}
      </section>
    </main>,
  ));
}
renderIsland();
const island = document.querySelector('main')!;
let point: Point = null;
let hit = false;
let leaveTimer: number | undefined;

function transition(action: Parameters<typeof nextMode>[1]) {
  const next = nextMode(mode, action);
  if (mode === next) return;
  if ((mode === 'idle' || mode === 'suppressed') && (next === 'hover' || next === 'pinned')) {
    checking = ready();
    void refresh();
  }
  mode = next;
  renderIsland();
}

let guideVisible = false;
function checkPointer() {
  const inside = !guideVisible && !!point && island.contains(document.elementFromPoint(point.x, point.y));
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
  input()?.blur();
  if (!guideVisible && document.hasFocus()) window.island.release();
}

island.addEventListener('click', event => {
  if ((event.target as Element).closest('#collapse')) return dismiss();
  transition('pin');
  input()?.focus();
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
}, visible => {
  guideVisible = visible;
  checkPointer();
  if (visible) dismiss();
  else {
    transition('pin');
    void refresh();
  }
});

window.addEventListener('focus', refresh);
void refresh();
// System Settings can change while the island stays visible without becoming key.
window.setInterval(() => {
  if (mode === 'hover' || mode === 'pinned') void refresh();
}, 1500);
