import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Box, ChevronRight, ChevronUp } from 'reicon-react';
import { modelAction, nextMode, type IslandBridge, type Mode, type Point, type PrivacyRow } from '../core/island.ts';
import type { ModelStatus } from '../core/model.ts';
import { PrivacyGuide } from './PrivacyGuide.tsx';
import { Button, Input } from './ui/basic.tsx';
import { Hint } from './ui/hint.tsx';
import './ui/embedded-font.ts';
import './island.css';

declare global { interface Window { island: IslandBridge } }

const root = createRoot(document.getElementById('root')!);
let mode: Mode = 'idle';
let rows: readonly PrivacyRow[] | null | undefined;
let draft = '';
let revision = 0;
let checking = false;
let status: ModelStatus | undefined;
let modelRevision = 0;
let opening = false;
let failed = false;
const input = () => document.querySelector('input');

async function readModel() {
  const request = ++modelRevision;
  const result = await window.island.modelStatus().catch(() => 'unavailable' as const);
  if (request !== modelRevision || !ready() || status === result) return;
  status = result;
  renderIsland();
}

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
  if (!ready()) {
    modelRevision++;
    status = undefined;
  } else if (mode === 'hover' || mode === 'pinned') void readModel();
  renderIsland();
}

function ready() {
  return rows?.length === 3 && rows.every(row => row.status === 'granted');
}

function EmptyChat() {
  return <div className="empty-chat" aria-hidden="true">
    <svg viewBox="0 0 400 128" fill="none">
      <defs>
        <linearGradient id="silk">
          <stop stopColor="#6497de" stopOpacity="0" />
          <stop offset=".32" stopColor="#88baff" />
          <stop offset=".55" stopColor="#e2f2ff" />
          <stop offset=".72" stopColor="#a1b9f2" />
          <stop offset="1" stopColor="#6589d0" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke="url(#silk)" strokeWidth=".75">
        {Array.from({ length: 41 }, (_, i) => {
          const t = i / 40;
          const bend = 24 * Math.sin(t * Math.PI);
          return <path key={i} opacity={0.12 + 0.6 * t ** 5}
            d={`M0 68 C80 68 102 ${24 + 90 * t} ${166 + bend} ${81 - 32 * t}
              S${252 + bend} ${112 - 93 * t} 304 ${65 + 15 * t} S365 60 400 60`} />;
        })}
      </g>
    </svg>
  </div>;
}

function renderIsland() {
  const open = mode === 'hover' || mode === 'pinned';
  const active = ready();
  const setup = status === 'setup' || status === 'unavailable';
  const showDraft = status !== undefined && !setup;
  const action = failed ? '重试打开设置' : status && modelAction(status);
  flushSync(() => root.render(
    <main aria-label="Wick 灵动岛" data-mode={mode} data-locked={!active} data-setup={active && setup}>
      <Button id="trigger" aria-label="展开 Wick" hidden={open} />
      <section inert={!open || checking}>
        <Hint text={open ? '收起 (Esc)' : undefined} side="left">
          <Button id="collapse" aria-label="收起 Wick"><ChevronUp size={18} /></Button>
        </Hint>
        {active ? <>
          <header>Wick <small>V2 预览</small>
            {showDraft && <Button id="models" disabled={opening}>
              <Box size={18} />{action}<ChevronRight size={16} />
            </Button>}
          </header>
          {setup && <div className="setup">
            {status === 'unavailable'
              ? <div><strong>默认模型暂不可用</strong><p>请检查服务商连接和模型选择。</p></div>
              : <div><strong>尚未选择默认模型</strong><p>先连接服务商，再选择默认模型。</p></div>}
            <Button id="setup-model" disabled={opening}>
              {action}<ChevronRight aria-hidden="true" size={16} />
            </Button>
          </div>}
          {showDraft && <EmptyChat />}
          {showDraft && <Input aria-label="本地草稿" autoComplete="off" spellCheck={false} placeholder="写下草稿…"
            defaultValue={draft} onChange={event => { draft = event.currentTarget.value; }} />}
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
  if ((event.target as Element).closest('#models, #setup-model')) {
    if (opening || !ready() || checking) return;
    opening = true;
    failed = false;
    renderIsland();
    void window.island.openModelSettings().catch(() => false).then(opened => {
      opening = false;
      failed = !opened;
      if (opened) dismiss();
      else void refresh();
      renderIsland();
    });
    return;
  }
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
}, state => {
  guideVisible = state === 'visible';
  checkPointer();
  if (state !== 'closed') dismiss();
  else {
    transition('pin');
    void refresh();
  }
}, result => {
  modelRevision++;
  if (!ready() || status === result) return;
  status = result;
  renderIsland();
});

window.addEventListener('focus', refresh);
void refresh();
// System Settings can change while the island stays visible without becoming key.
window.setInterval(() => {
  if (mode === 'hover' || mode === 'pinned') void refresh();
}, 1500);
