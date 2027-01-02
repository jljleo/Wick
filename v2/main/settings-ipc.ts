import { failure, type ModelSnapshot, type ModelStatus } from '../core/model.ts';
import { settingsRequest, settingsView, type SettingsResult, type SettingsView } from '../core/settings.ts';
import type { ModelHost } from './model-host.ts';
import type { HomeHost } from './home-host.ts';

type SettingsHost = Pick<ModelHost, 'run' | 'snapshot' | 'interrupt' | 'shutdown'>;
export type ShortcutHooks = {
  recording(active: boolean): void;
  available(value: string): boolean | Promise<boolean>;
  changed(): void;
};
type Ports<H extends SettingsHost = SettingsHost> = {
  owner(): Electron.WebContents | undefined;
  hooks?: ShortcutHooks;
  focused?(): boolean;
  home?(): Pick<HomeHost, 'readPreferences' | 'preference' | 'setVoiceKey'> | undefined;
  readStatus?(): Promise<ModelStatus>;
  provide(changed: (state: ModelSnapshot) => void): Promise<H>;
  send(view: SettingsView): void;
  status(value: ModelStatus): void;
  quit(): void;
};

export function settingsSession<H extends SettingsHost = SettingsHost>(ports: Ports<H>) {
  let host: H | undefined;
  let loading: Promise<H> | undefined;
  let closing = false;
  let epoch = 0;
  let sequence = 0;
  let recording: string | undefined;

  function stopRecording() {
    if (!recording) return;
    recording = undefined;
    ports.hooks?.recording(false);
  }

  function view(model?: ModelSnapshot): SettingsView {
    const next = ++sequence;
    const preferences = ports.home?.()?.readPreferences();
    const result = settingsView.safeParse({ kind: 'ready', sequence: next, model, preferences });
    return result.success ? result.data : { kind: 'unreadable', sequence: next };
  }

  function changed(state: ModelSnapshot) {
    if (closing) return;
    const next = view(state);
    if (ports.owner()) ports.send(next);
    if (next.kind === 'ready') ports.status(next.model.status);
  }

  async function provide() {
    if (host) return host;
    const pending = loading ??= ports.provide(changed);
    try { host = await pending; return host; }
    finally { if (loading === pending) loading = undefined; }
  }

  async function handle(event: Electron.IpcMainInvokeEvent, ...args: unknown[]): Promise<SettingsResult> {
    const owner = ports.owner();
    const invalid = { kind: 'error', error: 'invalid' } as const;
    if (!owner || event.sender !== owner || !event.senderFrame || event.senderFrame !== owner.mainFrame ||
        args.length !== 1) return invalid;
    const parsed = settingsRequest.safeParse(args[0]);
    if (!parsed.success) return invalid;
    if (parsed.data.type === 'quit') {
      ports.quit();
      return { kind: 'quitting' };
    }
    if (closing) return { kind: 'error', error: 'closing' };
    const request = parsed.data;
    if (request.type === 'voice-key-recording') {
      if (!request.active) {
        if (recording === request.id) stopRecording();
      } else {
        if (ports.focused?.() === false) return { kind: 'error', error: 'stale' };
        if (recording) return { kind: 'error', error: 'busy' };
        recording = request.id;
        try { ports.hooks?.recording(true); }
        catch {
          stopRecording();
          return { kind: 'error', error: 'unavailable' };
        }
      }
      return { kind: 'recording' };
    }
    const opened = epoch;
    const active = () => !closing && epoch === opened && owner === ports.owner() && event.senderFrame === owner.mainFrame;
    try {
      const service = await provide();
      if (!active()) return { kind: 'error', error: 'stale' };
      if (request.type === 'voice-key') {
        if (request.id !== recording || ports.focused?.() === false) return { kind: 'error', error: 'stale' };
        const home = ports.home?.();
        if (!home) return { kind: 'error', error: 'storage' };
        const available = ports.hooks?.available(request.value);
        if (available === false) return { kind: 'error', error: 'busy' };
        if (available instanceof Promise) {
          const ready = await available;
          if (!active() || request.id !== recording || ports.focused?.() === false) return { kind: 'error', error: 'stale' };
          if (!ready) return { kind: 'error', error: 'unavailable' };
        }
        try { home.setVoiceKey(request.value); }
        catch { return { kind: 'error', error: 'storage' }; }
        ports.hooks?.changed();
        return view(service.snapshot());
      }
      if (request.type === 'preference') {
        const home = ports.home?.();
        if (!home) return { kind: 'error', error: 'storage' };
        try { home.preference(request.key, request.value); }
        catch { return { kind: 'error', error: 'storage' }; }
        return view(service.snapshot());
      }
      const result = await service.run(owner.id, request);
      if (!active()) return { kind: 'error', error: 'stale' };
      const next = view(result);
      return next.kind === 'ready' ? next : invalid;
    } catch (error) {
      if (!active()) return { kind: 'error', error: 'stale' };
      if (!host) return view();
      const known = failure.safeParse(error instanceof Error ? error.message : '');
      return { kind: 'error', error: known.success ? known.data : 'invalid' };
    } finally {
      if (request.type === 'voice-key' && request.id === recording) stopRecording();
    }
  }

  const current = (): H | undefined => host;

  return {
    handle,
    stopRecording,
    current,
    get closing() { return closing; },
    async prepare() {
      if (closing) return;
      try {
        const service = await provide();
        const status = service.snapshot().status;
        if (!closing && status !== 'ready') ports.status(status);
      } catch {
        if (!closing) ports.status('unavailable');
      }
    },
    async status(): Promise<ModelStatus> {
      if (closing) return 'setup';
      try {
        if (!host && !loading && ports.readStatus) {
          const fast = await ports.readStatus();
          if (closing) return 'setup';
          return current()?.snapshot().status ?? fast;
        }
        const service = await provide();
        return closing ? 'setup' : service.snapshot().status;
      } catch { return 'unavailable'; }
    },
    release() {
      epoch++;
      stopRecording();
      host?.interrupt();
    },
    async shutdown() {
      closing = true;
      epoch++;
      stopRecording();
      const service = host ?? await loading?.catch(() => undefined);
      return service ? service.shutdown() : { storageFailure: false };
    },
  };
}
