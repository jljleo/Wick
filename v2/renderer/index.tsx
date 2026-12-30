import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Box, ChevronRight, ChevronUp, Gear } from 'reicon-react';
import { modelAction, nextMode, type IslandBridge, type Mode, type Point, type PrivacyRow } from '../core/island.ts';
import type { ModelStatus } from '../core/model.ts';
import { PrivacyGuide } from './PrivacyGuide.tsx';
import { IslandCompanion } from './IslandCompanion.tsx';
import { prepaintIsland } from './island-prepaint.tsx';
import { CompactStatus } from './CompactStatus.tsx';
import { Button } from './ui/basic.tsx';
import { conversation } from './conversation.ts';
import { Composer, History, compactResult, compactState, ReadError, StopExecution, preserveReadingPosition } from './home.tsx';
import type { HomeBridge } from '../core/home.ts';
import type { Surface } from '../core/voice.ts';
import { Hint } from './ui/hint.tsx';
import './ui/embedded-font.ts';
import './island.css';

declare global { interface Window { island: IslandBridge; home: HomeBridge } }

const root = createRoot(document.getElementById('root')!);
let mode: Mode = 'idle';
let cancelPrepaint: (() => void) | undefined;
let rows: readonly PrivacyRow[] | null | undefined;
const isOpen = () => mode === 'hover' || mode === 'pinned';
const chat = conversation(window.home, renderIsland, isOpen);
let revision = 0;
let checking = false;
let status: ModelStatus | undefined;
let modelRevision = 0;
let opening = false;
let failed = false;
let escapeUnavailable = false;
let lastSurface: Surface | undefined;
const input = () => document.querySelector('textarea');

async function readModel() {
  const request = ++modelRevision;
  const result = await window.island.modelStatus().catch(() => 'unavailable' as const);
  if (request !== modelRevision || !ready() || status === result) return;
  status = result;
  renderIsland();
}

async function readPermissions() {
  if (checking && ready() && (mode === 'hover' || mode === 'pinned') && lastSurface !== mode) {
    const opening = mode;
    lastSurface = opening;
    const result = await window.home.run({ type: 'surface', mode: opening }).catch(() => undefined);
    if (result?.kind === 'ok') return rows;
    if (lastSurface === opening) lastSurface = undefined;
  }
  return window.island.permissions().catch(() => null);
}

async function refresh() {
  const request = ++revision;
  const result = await readPermissions();
  if (request !== revision) return;
  const unchanged = rows === result || (rows && result && rows.length === result.length &&
    rows.every((row, i) => row.id === result[i]?.id && row.status === result[i]?.status));
  if (!checking && unchanged) return;
  const focusDraft = checking && mode === 'pinned';
  checking = false;
  const startup = rows === undefined;
  rows = result;
  if (startup && !ready() && mode !== 'suppressed') mode = 'pinned';
  if (!ready()) {
    modelRevision++;
    status = undefined;
    chat.lock();
  } else {
    void chat.refresh();
    void readModel();
  }
  renderIsland();
  if (focusDraft) input()?.focus();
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
  if (mode !== 'idle' && cancelPrepaint) {
    cancelPrepaint();
    cancelPrepaint = undefined;
  }
  const open = isOpen();
  const active = ready();
  const setup = status !== undefined && status !== 'ready';
  const showDraft = status === 'ready';
  const history = active && !!chat.items.length;
  const playback = active && !open && chat.state?.speech.playback;
  const caption = playback && playback.caption;
  const earlierCaption = caption && playback.answerId !== chat.items.at(-1)?.id;
  const vocal = playback && playback.phase !== 'captions';
  const result = active && !open && (compactResult(chat) ?? (escapeUnavailable && vocal && (
    <div id="island-result" role="status">全局 Esc 不可用，点击灵动岛后按 Esc 停播。</div>
  )));
  const notice = active && !open && (!result || vocal) ? compactState(chat) : undefined;
  const description = [(caption || notice) && 'island-status', result && 'island-result'].filter(Boolean).join(' ');
  const surface: Surface = !active ? 'locked' : mode === 'hover' || mode === 'pinned' ? mode : 'closed';
  const error = chat.readError ?? chat.state?.blocked;
  const restore = preserveReadingPosition(open);
  const action = failed ? '重试打开设置' : status && modelAction(status);
  const collapseHint = chat.state?.speech.playback ? '收起并继续朗读' : '收起 (Esc)';
  flushSync(() => root.render(
    <><main aria-label="Wick 灵动岛" data-mode={mode} data-locked={!active} data-setup={active && setup}
      data-chat={active && (!setup || history || !!error)} data-caption={!!caption} data-vocal={vocal || undefined}>
      <Button id="trigger" aria-label="展开 Wick" aria-describedby={description || undefined} hidden={open}>
        {caption ? <span id="island-status" role="status" className="subtitle">
          {earlierCaption && <small>旧回答</small>}{caption}
        </span> : notice && <CompactStatus notice={notice} />}
      </Button>
      <section inert={!open || checking}>
        <Hint text={open ? collapseHint : undefined} side="left">
          <Button id="collapse" aria-label="收起 Wick"><ChevronUp size={18} /></Button>
        </Hint>
        {active ? <>
          <header>{open && !checking && <IslandCompanion chat={chat} />}Wick
            {chat.state?.recovering && <small role="status">正在恢复…</small>}
            {!showDraft && <StopExecution chat={chat} />}
            {showDraft && <Button id="models" aria-label={action} disabled={opening}>
              <Gear aria-hidden="true" size={16} />{action}
            </Button>}
          </header>
          {history ? <History chat={chat} visible={open && !checking} modelReady={showDraft} /> : error ? <div />
            : (!status || !chat.state) ? <div className="model-loading" role="status" aria-label="正在读取对话"><Box size={20} /></div>
            : showDraft && <EmptyChat />}
          {setup && <div><ReadError chat={chat} /><div className="setup">
            {status === 'reconnect'
              ? <div><strong>服务商连接已失效</strong><p>重新登录或更新密钥后继续。</p></div>
              : status === 'unavailable'
              ? <div><strong>默认模型暂不可用</strong><p>请检查服务商连接和模型选择。</p></div>
              : <div><strong>尚未选择默认模型</strong><p>先连接服务商，再选择默认模型。</p></div>}
            <Button id="setup-model" disabled={opening}>
              {action}<ChevronRight aria-hidden="true" size={16} />
            </Button>
          </div></div>}
          {showDraft && <Composer chat={chat} />}
        </> : <PrivacyGuide rows={rows} refresh={refresh} />}
      </section>
    </main>{result}</>,
  ));
  restore(open && !checking && history ? chat.takeReveal() : undefined);
  if (lastSurface !== surface) {
    lastSurface = surface;
    void window.home.run({ type: 'surface', mode: surface }).catch(() => {});
  }
}
renderIsland();
const island = document.querySelector('main')!;
let point: Point = null;
let hit = false;
let enterTimer: number | undefined;
let leaveTimer: number | undefined;
const HOVER_ENTER_MS = 260;

function cancelEnter() {
  clearTimeout(enterTimer);
  enterTimer = undefined;
}

function transition(action: Parameters<typeof nextMode>[1]) {
  cancelEnter();
  const next = nextMode(mode, action);
  if (mode === next) return;
  const entering = !isOpen() && (next === 'hover' || next === 'pinned');
  mode = next;
  if (entering) {
    chat.clearNotice();
    checking = ready();
    void refresh();
  }
  if (next !== 'pinned') chat.requestReveal(undefined);
  renderIsland();
}

let guideVisible = false;
function checkPointer(allowHover = false) {
  const target = !guideVisible && point ? document.elementFromPoint(point.x, point.y) : null;
  const inside = !!target && island.contains(target);
  if (!inside) cancelEnter();
  else if (allowHover && mode === 'idle' && !enterTimer) {
    enterTimer = window.setTimeout(() => transition('enter'), HOVER_ENTER_MS);
  }
  if (inside === hit) return;
  hit = inside;
  window.island.hit(hit);
  clearTimeout(leaveTimer);
  if (hit) return;
  if (mode === 'suppressed') transition('leave');
  else leaveTimer = window.setTimeout(() => transition('leave'), 125);
}

function dismiss() {
  if (mode !== 'idle' || hit) transition('dismiss');
  if (!hit) transition('leave');
  input()?.blur();
  if (!guideVisible && document.hasFocus()) window.island.release();
}

island.addEventListener('click', event => {
  const target = event.target as Element;
  if (target.closest('#collapse')) return dismiss();
  if (target.closest('#thread, .composer button, .stop-run')) return;
  if (target.closest('#models, #setup-model')) {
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
  if (!checking) input()?.focus();
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
  void chat.silence();
  dismiss();
}, { capture: true });
window.addEventListener('blur', dismiss);
new ResizeObserver(() => checkPointer()).observe(island);
window.island.subscribe({
  layout(layout) {
    if (!island.dataset.form && mode === 'idle') cancelPrepaint = prepaintIsland(island);
    else cancelPrepaint?.();
    island.dataset.form = layout.notch ? 'notch' : 'pill';
    island.style.setProperty('--rest', layout.width + 'px');
    island.style.setProperty('--safe', layout.height + 'px');
  },
  pointer(value) {
    const moved = value?.x !== point?.x || value?.y !== point?.y;
    point = value;
    checkPointer(moved);
  },
  guide(state) {
    guideVisible = state === 'visible';
    checkPointer();
    if (state !== 'closed') dismiss();
    else {
      transition('pin');
      void refresh();
    }
  },
  model(result) {
    modelRevision++;
    if (!ready() || status === result) return;
    status = result;
    renderIsland();
  },
  dismiss,
  escapeUnavailable(value) {
    escapeUnavailable = value;
    renderIsland();
  },
});

window.addEventListener('focus', refresh);
window.home.subscribe(() => { if (ready()) void chat.refresh(); }, event => {
  if (event.type === 'pulse') {
    if (ready() && (mode === 'idle' || mode === 'suppressed')) chat.pulseFailure(event.runId);
  } else if (mode === 'pinned' && (rows === undefined || ready())) {
    chat.requestReveal(event.runId);
    if (ready() && !checking) void chat.refresh();
  }
});
void refresh();
// System Settings can change while the island stays visible without becoming key.
window.setInterval(() => {
  if (mode === 'hover' || mode === 'pinned' || chat.state?.speech.playback) void refresh();
}, 1500);
