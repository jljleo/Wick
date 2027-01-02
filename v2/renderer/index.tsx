import { useId } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Box, ChevronRight, Gear, Monitor } from 'reicon-react';
import { modelAction, nextMode, type IslandBridge, type Mode, type Point, type PrivacyRow } from '../core/island.ts';
import type { ModelStatus } from '../core/model.ts';
import { PrivacyGuide } from './PrivacyGuide.tsx';
import { prepaintIsland } from './island-prepaint.tsx';
import { CompactStatus, ListeningWave, type CompactNotice } from './CompactStatus.tsx';
import { Button } from './ui/basic.tsx';
import { conversation } from './conversation.ts';
import { Composer, History, compactResult, compactState, ReadError, ResultMessage, StopExecution, preserveReadingPosition } from './home.tsx';
import { shortcutLabel } from '../core/voice-shortcut.ts';
import { activeDictation } from '../core/dictation.ts';
import { escapeTarget, type HomeBridge } from '../core/home.ts';
import type { Surface } from '../core/voice.ts';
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

function MoonWave() {
  const dots = useId();
  return <svg viewBox="0 0 500 160" fill="none" aria-hidden="true">
    <defs>
      <pattern id={dots} width="3" height="3" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".8" fill="#9db3ce" />
      </pattern>
    </defs>
    <path fill={`url(#${dots})`} d="M0 91C100 98 129 16 204 56S320 149 392 85Q441 53 500 85V98C391 55 377 167 268 113S175 39 105 84Q45 119 0 91" />
    <path className="moon" fill="#f1e6cf" d="M320 36A13.2 13.2 0 1 0 335 51A12.25 12.25 0 0 1 320 36Z" />
    {Array.from({ length: 10 }, (_, i) => {
      const bright = i % 3 === 0;
      return <path key={i} stroke={bright ? '#eee7d8' : '#8093ad'} strokeWidth={bright ? 1.6 : .85}
        d={`M0 ${90 + .7 * i}C96 103 118 ${73 - 6 * i} 207 ${60 + 5 * i}
          S314 ${161 - 13 * i} 391 ${88 - 2 * i}Q434 ${44 + 5 * i} 500 ${84 + .6 * i}`} />;
    })}
  </svg>;
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });
const inputPhase = { starting: '准备中', listening: '录音中', captured: '已识别', recognizing: '识别中' };
const inputError = (key: string) => ({
  denied: { title: '语音权限不足', detail: '请在系统设置的隐私与安全性中允许 Wick 使用麦克风和语音识别。' },
  offline: { title: '本机中文识别不可用', detail: '请检查系统听写语言。' },
  unavailable: { title: '识别暂不可用', detail: '请按住' + key + ' 重试。' },
  empty: { title: '没听清', detail: '请按住' + key + ' 再说一次。' },
  timeout: { title: '语音输入超时', detail: '请按住' + key + ' 重试。' },
  send: { title: '语音未发送', detail: '请检查默认模型后重试。' },
  shortcut: { title: key + ' 不可用', detail: '请检查辅助功能权限或更换快捷键。' },
});

function cancelInput() {
  const current = activeDictation(chat.state?.dictation);
  if (!current) return false;
  void window.home.run({ type: 'cancel-dictation', id: current.id }).catch(() => {}).finally(() => chat.refresh());
  return true;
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
  const dictation = active ? chat.state?.dictation : null;
  const recording = activeDictation(dictation);
  const preview = recording && 'preview' in recording && recording.preview
    ? Array.from(graphemes.segment(recording.preview), part => part.segment).slice(open ? -7 : -4).join('')
    : undefined;
  const voiceKey = chat.state?.preferences.voiceKey ?? 'left_option';
  const key = shortcutLabel(voiceKey);
  const screenNotice = '发送文字或松开' + key + ' 时截取指针所在屏幕，当前模型可按需查看';
  const dictationNotice = '松开' + key + ' 截屏，当前模型可按需查看，取消即丢弃';
  const warning = dictation?.phase === 'error' && <ResultMessage {...inputError(key)[dictation.reason]} />;
  const phase = recording && inputPhase[recording.phase];
  const prompt = recording?.phase === 'captured' ? '已识别，松开发送' : phase;
  const captureNotice = phase ? '发文字或松键时截屏，当前模型可按需查看'
    : warning || chat.state?.recovering ? '发送文字时截屏' : screenNotice;
  const playback = active && !open && !recording && chat.state?.speech.playback;
  const caption = playback && playback.caption;
  const earlierCaption = caption && playback.answerId !== chat.items.at(-1)?.id;
  const vocal = playback && playback.phase !== 'captions';
  const conflict = escapeUnavailable && !open && !recording ? escapeTarget(chat.state) : undefined;
  const fallback = playback && playback.phase === 'captions'
    ? '点击灵动岛后关闭字幕' : conflict?.kind === 'execution' ? '点击灵动岛后按 Esc 停止执行' : '点击灵动岛后按 Esc 停播';
  const result = active && !open && !recording && (warning
    ? <div id="island-result" role="status">{warning}</div>
    : compactResult(chat) ?? (conflict && (
    <div id="island-result" role="status">全局 Esc 不可用，{fallback}。</div>
  )));
  const listening = recording?.phase === 'listening';
  const compactInput = phase && !open;
  const notice: CompactNotice | undefined = compactInput
    ? { marker: recording?.phase === 'starting' ? undefined : 'dictation', text: prompt + '，点击取消',
      status: listening ? 'listening' : recording?.phase === 'recognizing' ? 'thinking' : undefined }
    : active && !open && (!result || vocal || conflict?.kind === 'execution') ? compactState(chat) : undefined;
  const description = [
    (caption || notice) && 'island-status', compactInput && 'window-notice', result && 'island-result',
  ].filter(Boolean).join(' ');
  const surface: Surface = !active ? 'locked' : mode === 'hover' || mode === 'pinned' ? mode : 'closed';
  const error = chat.readError ?? chat.state?.blocked;
  const restore = preserveReadingPosition(open);
  const action = failed ? '重试打开设置' : status && modelAction(status);
  flushSync(() => root.render(
    <><main aria-label="Wick 灵动岛" data-mode={mode} data-locked={!active} data-setup={active && setup}
      data-chat={active && (!setup || history || !!error)} data-caption={!!caption} data-vocal={vocal || undefined}>
      <Button id="trigger" aria-label={phase ? '取消语音输入' : '展开 Wick'} title={phase ? '点击取消语音输入' : undefined} aria-describedby={description || undefined} hidden={open}>
        {caption ? <span id="island-status" role="status" className="subtitle">
          {earlierCaption && <small>旧回答</small>}{caption}
        </span> : notice && <CompactStatus notice={notice} preview={preview} />}
      </Button>
      {compactInput && <span id="window-notice" hidden>{dictationNotice}</span>}
      <section inert={!open || checking}>
        {active ? <>
          <header>Wick
            {open && phase && <Button id="cancel-dictation" aria-label="取消语音输入">
              {listening && <ListeningWave />}
              <span role="status" className={preview ? 'input-preview' : undefined}>{preview ?? prompt}</span><small>取消</small>
            </Button>}
            {open && (showDraft || phase) && <small className="window-notice" role={phase ? 'status' : undefined}>
              <Monitor size={14} aria-hidden="true" />{captureNotice}
            </small>}
            {open && warning && <small className="input-error" role="status">{warning}</small>}
            {chat.state?.recovering && <small role="status">正在恢复…</small>}
            {!showDraft && <StopExecution chat={chat} />}
            {showDraft && <Button id="models" aria-label={action} disabled={opening}>
              <Gear aria-hidden="true" size={16} />{action}
            </Button>}
          </header>
          {history ? <History chat={chat} visible={open && !checking} modelReady={showDraft} /> : error ? <div />
            : (!status || !chat.state) ? <div className="model-loading" role="status" aria-label="正在读取对话"><Box size={20} /></div>
            : showDraft && <div className="empty-chat"><MoonWave /></div>}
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
const HOVER_ENTER_MS = 400;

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
  if (!inside || activeDictation(chat.state?.dictation)) cancelEnter();
  else if (allowHover && mode === 'idle' && !enterTimer) {
    enterTimer = window.setTimeout(() => {
      enterTimer = undefined;
      if (!activeDictation(chat.state?.dictation)) transition('enter');
    }, HOVER_ENTER_MS);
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
  if (target.closest('#trigger, #cancel-dictation') && cancelInput()) return;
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
  if (event.repeat) return;
  if (event.altKey) { cancelInput(); return; }
  if (!ready()) { dismiss(); return; }
  const opened = mode;
  const observed = escapeTarget(chat.state) ?? null;
  void window.home.run({ type: 'escape', observed }).then(result => {
    if (result.kind === 'idle' && mode === opened) dismiss();
    if (result.kind === 'error') void chat.refresh();
  }).catch(() => {});
}, { capture: true });
window.addEventListener('blur', dismiss);
new ResizeObserver(() => checkPointer()).observe(island);
window.island.subscribe({
  layout(layout) {
    if (!island.dataset.form && mode === 'idle') cancelPrepaint = prepaintIsland(island, <MoonWave />);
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
  if (mode === 'hover' || mode === 'pinned' || chat.state?.speech.playback || activeDictation(chat.state?.dictation)) void refresh();
}, 1500);
