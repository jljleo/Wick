import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { VoiceService, type VoiceTimers } from '../src/voice/voice-service.ts';
import {
  DEFAULT_VOICE_SETTINGS,
  type VoiceAudioPort,
  type VoiceInferencePort,
  type VoicePermissionState,
  type VoiceSettings,
  type VoiceStateSnapshot,
} from '../src/voice/voice-contract.ts';
import type { VoiceModelManager } from '../src/voice/voice-models.ts';
import type { VoicePreferences } from '../src/voice/voice-preferences.ts';

type Act =
  | { op: 'ptt_start' }
  | { op: 'ptt_end' }
  | { op: 'hands_free_toggle' }
  | { op: 'cancel' }
  | { op: 'dismiss_error' }
  | { op: 'audio_chunk'; vad: 'silence' | 'speech' | 'speech_end'; rms: number }
  | { op: 'native_partial'; text: string }
  | { op: 'native_final'; text: string }
  | { op: 'native_error'; code: string }
  | { op: 'speak_reply' }
  | { op: 'playback_ended'; reason: 'completed' | 'interrupted' | 'error' }
  | { op: 'set_mic_perm'; perm: VoicePermissionState }
  | { op: 'advance_time'; ms: number };

type Reply = { ok: boolean; op: Act['op']; phase: VoiceStateSnapshot['phase'] };

interface Snap {
  state: VoiceStateSnapshot;
  isCapturing: boolean;
  pendingTimerCount: number;
  now: number;
  deliveredCount: number;
  errorSetAt: number | null;
}

class FakeClock implements VoiceTimers {
  current = 0;
  private nextHandle = 1;
  timers = new Map<number, { due: number; fn: () => void }>();

  setTimeout(handler: () => void, ms: number): unknown {
    const id = this.nextHandle++;
    this.timers.set(id, { due: this.current + Math.max(0, ms), fn: handler });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.timers.delete(handle);
  }

  now(): number {
    return this.current;
  }

  advance(ms: number): void {
    const target = this.current + ms;
    while (true) {
      let nextId: number | null = null;
      let nextDue = Infinity;
      for (const [id, entry] of this.timers) {
        if (entry.due <= target && entry.due < nextDue) {
          nextDue = entry.due;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.current = entry.due;
      entry.fn();
    }
    this.current = target;
  }
}

class Harness {
  clock = new FakeClock();
  micPerm: VoicePermissionState = 'granted';
  speechPerm: VoicePermissionState = 'granted';
  settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, ttsEnabled: true, sttEngine: 'auto', ttsEngine: 'native' };
  deliveredCount = 0;
  errorSetAt: number | null = null;
  service: VoiceService;

  constructor() {
    const audioPort: VoiceAudioPort = {
      isAvailable: () => true,
      getPermissions: async () => ({ microphone: this.micPerm, speechRecognition: this.speechPerm }),
      requestMicrophonePermission: async () => this.micPerm,
      openPermissionSettings: async () => {},
      startCapture: async () => { await Promise.resolve(); },
      stopCapture: async () => { await Promise.resolve(); },
      cancelCapture: async () => { await Promise.resolve(); },
      playPcm: async () => { await Promise.resolve(); },
      speakNative: async () => { await Promise.resolve(); },
      stopPlayback: async () => { await Promise.resolve(); },
    };
    const inferencePort: VoiceInferencePort = {
      getStatus: () => 'ready',
      initStt: async () => { await Promise.resolve(); },
      pushPcm: async () => ({ vadState: 'speech' as const }),
      finishStt: async () => ({ text: '测试语音' }),
      cancelStt: async () => { await Promise.resolve(); },
      synthesizeTts: async () => ({ sampleRate: 16000, pcm16: new Uint8Array(32) }),
      releaseModels: async () => {},
      shutdown: async () => {},
    };
    const preferences = {
      get: async () => ({ ...this.settings }),
      set: async (next: VoiceSettings) => { this.settings = { ...next }; return { ...this.settings }; },
    } as unknown as VoicePreferences;
    const models = {
      init: async () => {},
      isInstalled: () => false, // Force native tier to exercise native partial/final/error + timeout paths
      getModelDir: (id: string) => `/tmp/${id}`,
      getStates: () => [],
      download: async () => { throw new Error('unused'); },
      cancelDownload: async () => {},
      deleteModel: async () => {},
    } as unknown as VoiceModelManager;

    this.service = new VoiceService({
      audioPort,
      inferencePort,
      preferences,
      models,
      timers: this.clock,
      onTranscriptReady: async () => { this.deliveredCount += 1; },
      onStateChanged: snap => {
        if (snap.phase === 'error' && this.errorSetAt === null) this.errorSetAt = this.clock.now();
        else if (snap.phase !== 'error') this.errorSetAt = null;
      },
      silenceStopMs: 1200,
      initialSilenceTimeoutMs: 8000,
      maxCaptureMs: 60000,
      transcribingTimeoutMs: 10000,
      errorAutoClearMs: 2500,
      actionErrorAutoClearMs: 4000,
    });
  }

  async flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'ptt_start') {
      this.service.handleVoiceHotkey('ptt_start');
      await this.flushMicrotasks();
    } else if (action.op === 'ptt_end') {
      this.service.handleVoiceHotkey('ptt_end');
      await this.flushMicrotasks();
    } else if (action.op === 'hands_free_toggle') {
      this.service.handleVoiceHotkey('hands_free_toggle');
      await this.flushMicrotasks();
    } else if (action.op === 'cancel') {
      await this.service.cancelCapture();
      await this.flushMicrotasks();
    } else if (action.op === 'dismiss_error') {
      this.service.dismissError();
    } else if (action.op === 'audio_chunk') {
      await this.service.handleAudioChunk({ sampleRate: 16000, rmsLevel: action.rms });
      await this.flushMicrotasks();
    } else if (action.op === 'native_partial') {
      this.service.handleNativeSttPartial(action.text);
    } else if (action.op === 'native_final') {
      await this.service.handleNativeSttFinal(action.text);
      await this.flushMicrotasks();
    } else if (action.op === 'native_error') {
      this.service.handleNativeSttError({ code: action.code, message: 'err' });
      await this.flushMicrotasks();
    } else if (action.op === 'speak_reply') {
      await this.service.speakReply('好的，任务完成了。');
      await this.flushMicrotasks();
    } else if (action.op === 'playback_ended') {
      this.service.handlePlaybackEnded(action.reason);
    } else if (action.op === 'set_mic_perm') {
      this.micPerm = action.perm;
    } else if (action.op === 'advance_time') {
      this.clock.advance(action.ms);
      await this.flushMicrotasks();
    }
    return { ok: true, op: action.op, phase: this.service.getState().phase };
  }

  snapshot(): Snap {
    return {
      state: this.service.getState(),
      isCapturing: this.service.isCapturing(),
      pendingTimerCount: this.clock.timers.size,
      now: this.clock.now(),
      deliveredCount: this.deliveredCount,
      errorSetAt: this.errorSetAt,
    };
  }
}

const voiceHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { voice: typeof voiceHost }>({
  id: 'voice-service-state-machine',
  maxSteps: 16,
  concurrency: 2,
  hosts: { voice: voiceHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'ptt_start' }, 3),
      choice<Act>({ op: 'ptt_end' }, 3),
      choice<Act>({ op: 'hands_free_toggle' }, 2),
      choice<Act>({ op: 'cancel' }, 2),
      choice<Act>({ op: 'dismiss_error' }, 2),
      choice<Act>({ op: 'audio_chunk', vad: 'speech', rms: 0.4 }, 2),
      choice<Act>({ op: 'audio_chunk', vad: 'silence', rms: 0.0 }, 2),
      choice<Act>({ op: 'native_partial', text: '你好' }, 2),
      choice<Act>({ op: 'native_final', text: '你好世界' }, 2),
      choice<Act>({ op: 'native_final', text: '   ' }, 1),
      choice<Act>({ op: 'native_error', code: 'native_stt_failed' }, 1),
      choice<Act>({ op: 'speak_reply' }, 2),
      choice<Act>({ op: 'playback_ended', reason: 'completed' }, 2),
      choice<Act>({ op: 'playback_ended', reason: 'error' }, 2),
      choice<Act>({ op: 'set_mic_perm', perm: 'granted' }, 2),
      choice<Act>({ op: 'set_mic_perm', perm: 'denied' }, 1),
      choice<Act>({ op: 'advance_time', ms: 1500 }, 2),
      choice<Act>({ op: 'advance_time', ms: 5000 }, 2),
      choice<Act>({ op: 'advance_time', ms: 11000 }, 1),
    ];
  },
  act(w, action) {
    w.hosts.voice.send(action);
  },
  check(w) {
    const { state, isCapturing, now, errorSetAt } = w.snapshots.voice;
    // 1. isCapturing matches active capture phases
    expect(isCapturing, 'isCapturing-consistency').toEqual(
      state.phase === 'starting' || state.phase === 'listening' || state.phase === 'transcribing',
    );
    // 2. Idle must never keep stale audio level, active tiers, or triggerMode
    if (state.phase === 'idle') {
      expect(state.activeSttTier, 'idle-clears-stt-tier').toEqual(null);
      expect(state.activeTtsTier, 'idle-clears-tts-tier').toEqual(null);
      expect(state.audioLevel, 'idle-clears-audio-level').toEqual(0);
      expect(state.triggerMode, 'idle-clears-triggerMode').toEqual(null);
    }
    // 3. Error phase must have an error payload and must auto-clear within actionErrorAutoClearMs (4000ms)
    if (state.phase === 'error') {
      assert(state.error !== null, 'error-phase-has-payload');
      expect(state.activeSttTier, 'error-clears-stt-tier').toEqual(null);
      expect(state.activeTtsTier, 'error-clears-tts-tier').toEqual(null);
      if (errorSetAt !== null) {
        assert(
          now - errorSetAt < 4500,
          'error-auto-clears',
          `error ${state.error?.code} stayed in error phase for ${now - errorSetAt}ms`,
        );
      }
    }
    // 4. Speaking must never overlap with activeSttTier
    if (state.phase === 'speaking') {
      expect(state.activeSttTier, 'speaking-clears-stt-tier').toEqual(null);
    }
  },
});
