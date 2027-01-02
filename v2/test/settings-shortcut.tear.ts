import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { settingsSession } from '../main/settings-ipc.ts';

type Action = 'record' | 'cancel' | 'blur' | 'close' | 'save' | 'conflict' | 'old-save' | 'old-cancel';
type State = { recording: boolean; writes: number; registrations: number };

function fixture() {
  const owner = { id: 1, mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame } as Electron.IpcMainInvokeEvent;
  const model = { revision: 0, selection: null, status: 'setup' as const, providers: [], refreshing: [], saving: false };
  const prefs = { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' };
  const observed: State = { recording: false, writes: 0, registrations: 0 };
  const session = settingsSession({
    owner: () => owner as Electron.WebContents,
    home: () => ({
      readPreferences: () => prefs, preference() {},
      setVoiceKey(value) { prefs.voiceKey = value; observed.writes++; },
    }),
    hooks: {
      recording(active) { observed.recording = active; },
      available: value => value !== 'Alt+Space',
      changed() { observed.registrations++; },
    },
    provide: async () => ({
      snapshot: () => model, run: async () => model, interrupt() {}, shutdown: async () => ({ storageFailure: false }),
    }),
    send() {}, status() {}, quit() {},
  });
  let current = crypto.randomUUID();
  let previous = crypto.randomUUID();
  return {
    async apply(action: Action) {
      if (action === 'blur') return session.stopRecording();
      if (action === 'close') return session.release();
      if (action === 'record') {
        previous = current;
        current = crypto.randomUUID();
      }
      const id = action.startsWith('old-') ? previous : current;
      if (action === 'save' || action === 'conflict' || action === 'old-save') {
        await session.handle(event, { type: 'voice-key', id, value: action === 'conflict' ? 'Alt+Space' : 'Control+Shift+V' });
      } else {
        await session.handle(event, { type: 'voice-key-recording', id, active: action === 'record' });
      }
    },
    observe: () => ({ ...observed }),
    close: async () => { await session.shutdown(); },
  };
}

const settings = host<ReturnType<typeof fixture>, Action, void, State>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(), close: app => app.close(),
});

export default test<Action, State, { settings: typeof settings }>({
  id: 'v2-settings-shortcut', hosts: { settings }, maxSteps: 20,
  state: () => ({ recording: false, writes: 0, registrations: 0 }),
  choices({ state }) {
    const actions: Action[] = state.recording
      ? ['cancel', 'blur', 'close', 'save', 'conflict', 'old-save', 'old-cancel']
      : ['record', 'save', 'cancel'];
    return actions.map(action => choice(action));
  },
  act({ hosts, state }, action) {
    hosts.settings.send(action);
    if (action === 'old-save' || action === 'old-cancel') return;
    if (state.recording && action === 'save') {
      state.writes++;
      state.registrations++;
    }
    state.recording = action === 'record';
  },
  check(w) {
    expect(w.snapshots.settings, 'only-live-recording-writes-and-reregisters').toEqual(w.state);
  },
});
