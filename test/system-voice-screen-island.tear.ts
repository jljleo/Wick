import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { VoiceService, type VoiceTimers } from '../src/voice/voice-service.ts';
import {
  DEFAULT_VOICE_SETTINGS,
  type VoiceAudioPort,
  type VoiceInferencePort,
  type VoiceSettings,
  type VoiceStateSnapshot,
} from '../src/voice/voice-contract.ts';
import type { VoiceModelManager } from '../src/voice/voice-models.ts';
import type { VoicePreferences } from '../src/voice/voice-preferences.ts';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import { HotkeyArbiter } from '../src/electron/hotkey-arbiter.ts';
import {
  DualWindowController,
  type CompanionPanelPort,
  type DisplayDescriptor,
  type MainWindowPort,
  type Rect,
} from '../src/electron/window-topology.ts';
import type { IslandSurface } from '../src/electron/island-machine.ts';
import { applyHelperStatusToVoice } from '../src/electron/host-app.ts';
import { UserError } from '../src/storage/domain.ts';

type Act =
  | { op: 'ptt_start' }
  | { op: 'ptt_end' }
  | { op: 'hands_free_toggle' }
  | { op: 'native_partial'; text: string }
  | { op: 'native_final'; text: string }
  | { op: 'native_error'; code: string }
  | { op: 'speak_reply' }
  | { op: 'playback_ended'; reason: 'completed' | 'error' }
  | { op: 'trigger_escape' }
  | { op: 'set_annotation_overlay'; active: boolean }
  | { op: 'helper_status'; status: 'ready' | 'degraded' | 'unsupported' }
  | { op: 'stealth'; stealth: boolean }
  | { op: 'app_hidden'; hidden: boolean }
  | { op: 'main_focus'; focused: boolean }
  | { op: 'companion_blur' }
  | { op: 'advance_time'; ms: number }
  | { op: 'set_screen_ephemeral'; ephemeral: boolean }
  | { op: 'auto_capture'; runId: string }
  | { op: 'commit_screen'; runId: string }
  | { op: 'rollback_screen'; runId: string };

type Reply = { ok: boolean; op: Act['op']; phase: VoiceStateSnapshot['phase'] };

interface Snap {
  voicePhase: VoiceStateSnapshot['phase'];
  voiceHasError: boolean;
  voiceCaptureActive: boolean;
  voiceIslandActive: boolean;
  annotationOverlayActive: boolean;
  registeredKeys: string[];
  surface: IslandSurface;
  stealth: boolean;
  appHidden: boolean;
  panelVisible: boolean;
  ignoreMouseEvents: boolean | null;
  ephemeral: boolean;
  diskFileCount: number;
  ephemeralWroteToDisk: boolean;
}

const DISPLAY: DisplayDescriptor = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
};

const FAKE_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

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

class CoupledVoiceScreenIsland {
  root: string;
  clock = new FakeClock();
  arbiter: HotkeyArbiter;
  topology: DualWindowController;
  voice: VoiceService;
  screen: ScreenCapability;
  screenPrefs: ScreenPreferences;

  osRegistered = new Map<string, () => void>();
  panelVisible = true;
  ignoreMouseEvents: boolean | null = null;
  bounds: Rect = { x: 0, y: 0, width: 640, height: 420 };
  appHidden = false;
  annotationOverlayActive = false;
  ephemeral = false;
  ephemeralWroteToDisk = false;
  settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, ttsEnabled: true, sttEngine: 'auto', ttsEngine: 'native' };

  constructor() {
    this.root = mkdtempSync(join(tmpdir(), 'walla-tear-voice-island-'));
    this.screenPrefs = new ScreenPreferences(this.root);

    this.arbiter = new HotkeyArbiter({
      globalShortcut: {
        register: (acc, cb) => {
          if (this.osRegistered.has(acc)) return false;
          this.osRegistered.set(acc, cb);
          return true;
        },
        unregister: acc => {
          this.osRegistered.delete(acc);
        },
      },
      setHelperVoiceHotkey: async () => {},
    });

    this.topology = new DualWindowController({
      directory: this.root,
      screen: {
        getPrimaryDisplay: () => DISPLAY,
        getDisplayMatching: () => DISPLAY,
        getDisplayAtCursor: () => DISPLAY,
        getAllDisplays: () => [DISPLAY],
        getCursorScreenPoint: () => ({ x: 756, y: 20 }),
      },
      shortcuts: {
        register: () => true,
        unregister: () => {},
      },
      onCompanionDismiss: () => {
        // Exact production wiring from src/electron/host-app.ts: dismisses voice error when clicking outside
        this.voice.dismissError();
      },
      now: () => 1_700_000_000_000,
    });

    const companion: CompanionPanelPort = {
      getBounds: () => ({ ...this.bounds }),
      setBounds: next => { this.bounds = { ...next }; },
      showInactive: () => { this.panelVisible = true; },
      show: () => { this.panelVisible = true; },
      focus: () => {},
      hide: () => { this.panelVisible = false; },
      isVisible: () => this.panelVisible,
      isDestroyed: () => false,
      setIgnoreMouseEvents: ignore => { this.ignoreMouseEvents = ignore; },
      sendEvent: () => {},
    };
    const main: MainWindowPort = {
      show: () => {},
      hide: () => {},
      focus: () => {},
      isMinimized: () => false,
      restore: () => {},
      isDestroyed: () => false,
      sendEvent: () => {},
    };
    this.topology.attachCompanion(companion);
    this.topology.attachMain(main);

    const audioPort: VoiceAudioPort = {
      isAvailable: () => true,
      getPermissions: async () => ({ microphone: 'granted', speechRecognition: 'granted' }),
      requestMicrophonePermission: async () => 'granted',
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
      isInstalled: () => false,
      getModelDir: (id: string) => `/tmp/${id}`,
      getStates: () => [],
      download: async () => { throw new Error('unused'); },
      cancelDownload: async () => {},
      deleteModel: async () => {},
    } as unknown as VoiceModelManager;

    this.voice = new VoiceService({
      audioPort,
      inferencePort,
      preferences,
      models,
      timers: this.clock,
      onTranscriptReady: async () => {},
      // Exact production wiring from src/electron/host-app.ts (#broadcastVoiceState)
      onStateChanged: snap => {
        const captureActive = snap.phase === 'starting' || snap.phase === 'listening' || snap.phase === 'transcribing';
        const islandActive = captureActive || (snap.phase === 'error' && Boolean(snap.error));
        this.topology.setVoiceListeningActive(islandActive);
        this.arbiter.setEscapeLayer('voice_capture', captureActive, () => {
          void this.voice.cancelCapture();
        });
      },
      silenceStopMs: 1200,
      initialSilenceTimeoutMs: 8000,
      maxCaptureMs: 60000,
      transcribingTimeoutMs: 10000,
      errorAutoClearMs: 2500,
      actionErrorAutoClearMs: 4000,
    });

    this.screen = new ScreenCapability({
      preferences: this.screenPrefs,
      stagedTtlMs: 0,
    });
  }

  private countAttachmentFiles(): number {
    const dir = join(this.root, 'attachments');
    if (!existsSync(dir)) return 0;
    let count = 0;
    const walk = (p: string) => {
      for (const entry of readdirSync(p, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(p, entry.name));
        else count += 1;
      }
    };
    walk(dir);
    return count;
  }

  async flush(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'ptt_start') {
      this.voice.handleVoiceHotkey('ptt_start');
      await this.flush();
    } else if (action.op === 'ptt_end') {
      this.voice.handleVoiceHotkey('ptt_end');
      await this.flush();
    } else if (action.op === 'hands_free_toggle') {
      this.voice.handleVoiceHotkey('hands_free_toggle');
      await this.flush();
    } else if (action.op === 'native_partial') {
      this.voice.handleNativeSttPartial(action.text);
    } else if (action.op === 'native_final') {
      this.voice.handleNativeSttFinal(action.text);
      await this.flush();
    } else if (action.op === 'native_error') {
      this.voice.handleNativeSttError({ code: action.code, message: 'err' });
      await this.flush();
    } else if (action.op === 'speak_reply') {
      await this.voice.speakReply('好的，完成了。');
      await this.flush();
    } else if (action.op === 'playback_ended') {
      this.voice.handlePlaybackEnded(action.reason);
      await this.flush();
    } else if (action.op === 'trigger_escape') {
      this.osRegistered.get('Escape')?.();
      await this.flush();
    } else if (action.op === 'set_annotation_overlay') {
      this.annotationOverlayActive = action.active;
      this.arbiter.setEscapeLayer('annotation_overlay', action.active, () => {
        this.annotationOverlayActive = false;
        this.arbiter.setEscapeLayer('annotation_overlay', false);
      });
    } else if (action.op === 'helper_status') {
      applyHelperStatusToVoice(action.status, this.voice);
      await this.flush();
    } else if (action.op === 'stealth') {
      await this.topology.setStealth(action.stealth);
    } else if (action.op === 'app_hidden') {
      this.appHidden = action.hidden;
      this.topology.setAppHidden(action.hidden);
    } else if (action.op === 'main_focus') {
      if (action.focused) this.topology.handleMainFocus();
      else this.topology.handleMainBlur();
    } else if (action.op === 'companion_blur') {
      this.topology.handleCompanionBlur();
      await this.flush();
    } else if (action.op === 'advance_time') {
      this.clock.advance(action.ms);
      await this.flush();
    } else if (action.op === 'set_screen_ephemeral') {
      this.ephemeral = action.ephemeral;
      await this.screenPrefs.set({ autoContextEnabled: true, ephemeral: action.ephemeral });
    } else if (action.op === 'auto_capture') {
      const before = this.countAttachmentFiles();
      const staged = this.ephemeral
        ? await this.screen.stageEphemeralAutoFrame({
          data: FAKE_PNG.toString('base64'),
          mimeType: 'image/png',
        })
        : await this.screen.stageRawImage({
          source: 'paste',
          label: '截图',
          mimeType: 'image/png',
          bytes: FAKE_PNG,
        });
      const run = {
        session: { sessionId: 's1', directory: this.root },
        taskId: 'task-1',
        runId: action.runId,
        signal: new AbortController().signal,
        active: () => true,
      };
      try {
        await this.screen.prepareRunAttachments(run, [staged.id]);
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
      }
      const after = this.countAttachmentFiles();
      if (this.ephemeral && after > before) this.ephemeralWroteToDisk = true;
    } else if (action.op === 'commit_screen') {
      this.screen.commitRunAttachments(action.runId);
    } else if (action.op === 'rollback_screen') {
      await this.screen.rollbackRunAttachments(action.runId);
    }
    return { ok: true, op: action.op, phase: this.voice.getState().phase };
  }

  snapshot(): Snap {
    const v = this.voice.getState();
    const captureActive = v.phase === 'starting' || v.phase === 'listening' || v.phase === 'transcribing';
    const islandActive = captureActive || (v.phase === 'error' && Boolean(v.error));
    const t = this.topology.getState();
    return {
      voicePhase: v.phase,
      voiceHasError: v.error !== null,
      voiceCaptureActive: captureActive,
      voiceIslandActive: islandActive,
      annotationOverlayActive: this.annotationOverlayActive,
      registeredKeys: [...this.osRegistered.keys()].sort(),
      surface: t.surface,
      stealth: t.stealth,
      appHidden: this.appHidden,
      panelVisible: this.panelVisible,
      ignoreMouseEvents: this.ignoreMouseEvents,
      ephemeral: this.ephemeral,
      diskFileCount: this.countAttachmentFiles(),
      ephemeralWroteToDisk: this.ephemeralWroteToDisk,
    };
  }

  async close(): Promise<void> {
    this.arbiter.dispose();
    await this.topology.dispose();
    rmSync(this.root, { recursive: true, force: true });
  }
}

const voiceIslandHost = host<CoupledVoiceScreenIsland, Act, Reply, Snap>({
  open: () => new CoupledVoiceScreenIsland(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
  close: app => app.close(),
});

export default test<Act, Record<string, never>, { sys: typeof voiceIslandHost }>({
  id: 'system-voice-screen-island-coupled',
  maxSteps: 18,
  concurrency: 3,
  hosts: { sys: voiceIslandHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'ptt_start' }, 3),
      choice<Act>({ op: 'ptt_end' }, 2),
      choice<Act>({ op: 'hands_free_toggle' }, 2),
      choice<Act>({ op: 'native_partial', text: '正在说' }, 2),
      choice<Act>({ op: 'native_final', text: '帮我查一下' }, 2),
      choice<Act>({ op: 'native_error', code: 'native_stt_failed' }, 2),
      choice<Act>({ op: 'speak_reply' }, 2),
      choice<Act>({ op: 'playback_ended', reason: 'completed' }, 2),
      choice<Act>({ op: 'playback_ended', reason: 'error' }, 1),
      choice<Act>({ op: 'trigger_escape' }, 3),
      choice<Act>({ op: 'set_annotation_overlay', active: true }, 1),
      choice<Act>({ op: 'set_annotation_overlay', active: false }, 1),
      choice<Act>({ op: 'helper_status', status: 'degraded' }, 1),
      choice<Act>({ op: 'helper_status', status: 'unsupported' }, 1),
      choice<Act>({ op: 'helper_status', status: 'ready' }, 1),
      choice<Act>({ op: 'stealth', stealth: true }, 2),
      choice<Act>({ op: 'stealth', stealth: false }, 2),
      choice<Act>({ op: 'app_hidden', hidden: true }, 1),
      choice<Act>({ op: 'app_hidden', hidden: false }, 2),
      choice<Act>({ op: 'main_focus', focused: true }, 2),
      choice<Act>({ op: 'main_focus', focused: false }, 1),
      choice<Act>({ op: 'companion_blur' }, 2),
      choice<Act>({ op: 'advance_time', ms: 3000 }, 2),
      choice<Act>({ op: 'set_screen_ephemeral', ephemeral: true }, 2),
      choice<Act>({ op: 'set_screen_ephemeral', ephemeral: false }, 1),
      choice<Act>({ op: 'auto_capture', runId: 'r1' }, 2),
      choice<Act>({ op: 'commit_screen', runId: 'r1' }, 1),
      choice<Act>({ op: 'rollback_screen', runId: 'r1' }, 1),
    ];
  },
  act(w, action) {
    w.hosts.sys.send(action);
  },
  check(w) {
    const s = w.snapshots.sys;
    // 1. Escape hotkey is registered iff voice_capture or annotation_overlay is active
    const escapeWanted = s.voiceCaptureActive || s.annotationOverlayActive;
    expect(s.registeredKeys.includes('Escape'), 'escape-matches-voice-and-overlay').toEqual(escapeWanted);

    // 2. When voice island is active (capture or error) and not stealth/appHidden, surface must be voice_listening and visible
    if (s.voiceIslandActive && !s.stealth && !s.appHidden) {
      expect(s.surface, 'voice-island-surface-wins').toEqual('voice_listening');
      expect(s.panelVisible, 'voice-island-visible').toEqual(true);
      expect(s.ignoreMouseEvents, 'voice-island-clickable').toEqual(false);
    }

    // 3. When stealth is enabled (no desktop control here), panel must stay hidden & mouse-passthrough
    if (s.stealth) {
      expect(s.panelVisible, 'stealth-hides-panel').toEqual(false);
      expect(s.ignoreMouseEvents, 'stealth-passthrough').toEqual(true);
    }

    // 4. App hidden always hides the panel
    if (s.appHidden) {
      expect(s.panelVisible, 'app-hidden-hides-panel').toEqual(false);
    }

    // 5. Ephemeral mode must NEVER write auto-capture files to disk
    assert(!s.ephemeralWroteToDisk, 'ephemeral-zero-disk-write');
  },
});
