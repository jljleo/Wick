import { choice, expect, host, test } from '@anomaly/tear/mbt';
import type { DictationState } from '../core/dictation.ts';
import { voiceBinding } from '../core/voice-shortcut.ts';
import { createDictation } from '../main/dictation.ts';
import type { VoiceAction } from '../main/voice-combo.ts';

type Action = 'partial' | 'toggle' | 'hold' | 'tap' | 'release' | 'deniedRelease' | 'combo' | 'final' | 'noSpeech' | 'cancel' | 'stale' | 'reset' | 'enable' | 'fn' | 'chord' | 'pair' | 'close';
type State = {
  registered: 'left_option' | 'fn' | 'chord' | 'pair' | null; closed: boolean; phase: 'listening' | 'recognizing' | 'error' | null;
  starts: number; sent: number[]; early: boolean; captions: boolean; preview: string | null;
};
type Snapshot = { registered: string | null; preview: string | null; phase: DictationState['phase'] | null; starts: number; sent: number[] };

function fixture() {
  let key: ((action: VoiceAction) => void) | undefined;
  let final: ((text: string) => void) | undefined;
  let noSpeech: (() => void) | undefined;
  let level: ((value: number) => void) | undefined;
  let starts = 0;
  let captions = false;
  let partial: ((text: string) => void) | undefined;
  let recording = false;
  let registered: string | null = null;
  let pending: string | undefined;
  let screen = true;
  const sent: number[] = [];
  const ids: string[] = [];
  const controller = createDictation({
    onNativeSttPartial(fn) { partial = fn; return () => { partial = undefined; }; },
    onNativeSttFinal(fn) { final = fn; return () => { final = undefined; }; },
    onAudioLevel(fn) { level = fn; return () => { level = undefined; }; },
    onNativeSttError(fn) {
      noSpeech = () => fn({ code: 'capture_failed', message: 'No speech detected' });
      return () => { noSpeech = undefined; };
    },
    async setVoiceHotkey({ key, holdMs }) {
      if (recording || pending || partial) throw new Error('registration before cleanup');
      if (key !== 'none') throw new Error('duplicate hotkey source');
      return { key, holdMs, tapActive: false, accessibility: 'granted' };
    },
    async getSpeechPermissions() { return { microphone: 'granted', speechRecognition: 'granted' }; },
    async startAudioCapture() {
      if (recording) throw new Error('overlap');
      recording = true;
      starts++;
    },
    async stopAudioCapture() { recording = false; },
    async cancelAudioCapture() { recording = false; },
  }, {
    combo: {
      reserve: () => true,
      held: () => !!registered,
      bind(binding, send) {
        if (registered || recording || pending || partial) throw new Error('combo before cleanup');
        registered = 'codes' in binding ? (binding.codes.length === 1 ? binding.accelerator : 'pair') : 'chord';
        key = send;
        return true;
      },
      reset() { registered = null; key = undefined; },
    },
    inputCaptions: () => captions, held: async code => code === (registered === 'fn' ? 63 : 58),
    allowed: () => true, interrupt() {}, changed() {},
    beginCapture(defer) {
      if (pending) throw new Error('overlap');
      defer(() => {
        if (recording) throw new Error('screen probe before stop');
        return screen;
      });
      return pending = String(starts);
    },
    discardCapture(token) {
      if (pending !== token) throw new Error('wrong discard');
      pending = undefined;
    },
    submit(text, token) {
      if (!pending || token !== pending || token !== text) throw new Error('wrong capture');
      pending = undefined;
      sent.push(Number(text));
    },
  });
  return {
    async apply(action: Action) {
      screen = action !== 'deniedRelease';
      switch (action) {
        case 'partial': partial?.('临时' + starts); break;
        case 'toggle': captions = !captions; controller.captionsChanged(captions); break;
        case 'hold': key?.('ptt_prepare'); key?.('ptt_start'); break;
        case 'tap': key?.('ptt_prepare'); key?.('cancel'); break;
        case 'combo': key?.('cancel'); key?.('ptt_end'); break;
        case 'deniedRelease':
        case 'release': key?.('ptt_end'); break;
        case 'final': recording = false; final?.(String(starts)); break;
        case 'noSpeech': noSpeech?.(); break;
        case 'cancel': controller.cancel(); break;
        case 'stale': controller.cancel(ids.at(-2) ?? 'unknown'); break;
        case 'reset': controller.reset(); break;
        case 'enable': controller.enable(voiceBinding('left_option')!); break;
        case 'pair': controller.enable({ accelerator: 'left_control+left_option', codes: [59, 58] }); break;
        case 'chord': controller.enable({ accelerator: 'Alt+Space', modifiers: 2, code: 49 }); break;
        case 'fn': controller.enable(voiceBinding('fn')!); break;
        case 'close': controller.close(); break;
      }
      await new Promise<void>(resolve => setImmediate(resolve));
      if (action === 'hold') level?.(0);
      const current = controller.state();
      if (current && action === 'hold') ids.push(current.id);
      if (current && current.id !== ids.at(-1)) throw new Error('owner');
      if (pending !== (current?.phase === 'recognizing' ? String(starts) : undefined)) throw new Error('screen');
      if (!!partial !== (captions && current?.phase === 'listening')) throw new Error('partial listener');
      if (recording !== (current?.phase === 'listening')) throw new Error('capture');
    },
    observe() {
      const current = controller.state();
      const preview = current && 'preview' in current ? current.preview : undefined;
      return { registered, phase: current?.phase ?? null, preview: preview ?? null, starts, sent: [...sent] };
    },
    close: controller.close,
  };
}

const input = host<ReturnType<typeof fixture>, Action, void, Snapshot>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(), close: app => app.close(),
});

export default test<Action, State, { input: typeof input }>({
  id: 'v2-dictation', hosts: { input }, maxSteps: 24,
  state: () => ({ registered: null, closed: false, phase: null, starts: 0, sent: [], early: false, captions: false, preview: null }),
  choices({ state: s }) {
    if (!s.registered) return [choice<Action>('enable', 5), choice<Action>('hold'), choice<Action>('final')];
    const options: Action[] = ['partial', 'toggle', 'cancel', 'stale', 'reset', 'enable', 'fn', 'chord', 'pair', 'final', 'close'];
    if (s.phase === 'listening') options.push('toggle', 'partial', 'combo', 'release', 'release', 'deniedRelease', 'final');
    else options.push('tap', 'hold', 'hold', 'hold', 'hold');
    if (s.phase === 'recognizing') options.push('noSpeech');
    return options.map(action => choice(action));
  },
  act({ hosts, state: s }, action) {
    hosts.input.send(action);
    if ((action === 'enable' || action === 'fn' || action === 'chord' || action === 'pair') && !s.closed) {
      const next = action === 'enable' ? 'left_option' : action;
      if (s.registered !== next) s.phase = null;
      s.registered = next;
    }
    if (!s.registered) return;
    if (action === 'close') s.closed = true;
    if (action === 'reset' || action === 'close') s.registered = null;
    if (!s.registered || action === 'cancel' || action === 'combo' || action === 'noSpeech') s.phase = null;
    if (action === 'hold') { s.phase = 'listening'; s.starts++; s.early = false; }
    if (action === 'toggle') s.captions = !s.captions;
    if (s.phase === 'listening' && !s.early) {
      if (action === 'partial' && s.captions) s.preview = '临时' + s.starts;
      if (action === 'final') {
        s.early = true;
        if (s.captions) s.preview = String(s.starts);
      }
    }
    if (action === 'release') s.phase = 'recognizing';
    if (action === 'deniedRelease') s.phase = 'error';
    if (s.phase !== 'listening' || !s.captions) s.preview = null;
    if (s.phase === 'recognizing' && (s.early || action === 'final')) {
      s.sent.push(s.starts);
      s.phase = null;
    }
  },
  check(w) {
    const { registered, starts, sent, early } = w.state;
    const phase = early && w.state.phase === 'listening' ? 'captured' : w.state.phase;
    expect(w.snapshots.input, 'only-released-current-final-submits-once').toEqual({
      registered, phase, preview: w.state.preview, starts, sent: [...sent],
    });
  },
});
