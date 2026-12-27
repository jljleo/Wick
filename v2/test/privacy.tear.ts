import { choice, expect, host, test } from '@anomaly/tear/mbt';
import type { PrivacyRow } from '../core/island.ts';
import { privacyHandlers } from '../main/privacy.ts';

type Status = PrivacyRow['status'];
type Action = { op: 'change'; status: Status } | { op: 'list' | 'open' | 'navigate' | 'foreign' | 'invalid' };

function fixture() {
  const owner = { mainFrame: {} };
  const event = () => ({ sender: owner, senderFrame: owner.mainFrame } as Electron.IpcMainInvokeEvent);
  const calls: string[] = [];
  let mic: Status = 'not-determined';
  const handlers = privacyHandlers(owner as Electron.WebContents, {
    isTrustedAccessibilityClient(prompt) { calls.push('access:' + prompt); return true; },
    getMediaAccessStatus(source) {
      calls.push(source);
      if (source === 'screen') throw new Error('probe failed');
      return mic;
    },
    async askForMediaAccess(source) { calls.push('prompt:' + source); return false; },
  }, async url => { calls.push(url); });

  return {
    calls,
    async apply(action: Action) {
      calls.length = 0;
      const request = event();
      switch (action.op) {
        case 'change': mic = action.status; return;
        case 'list':
          for (const row of handlers.list(request)) calls.push(row.id + ':' + row.status);
          return;
        case 'open': {
          const result = await handlers.open(request, 'microphone');
          if (result) calls.push('restricted:' + result.restricted);
          return;
        }
        case 'navigate': owner.mainFrame = {}; break;
        case 'foreign': request.sender = {} as Electron.WebContents; break;
        case 'invalid': break;
      }
      try { await handlers.open(request, action.op === 'invalid' ? 'camera' : 'microphone'); }
      catch (error) { calls.push(String(error)); }
    },
  };
}

const privacy = host<ReturnType<typeof fixture>, Action, void, readonly string[]>({
  open: fixture,
  act: (app, action) => app.apply(action),
  observe: app => [...app.calls],
});

export default test<Action, { mic: Status; calls: string[] }, { privacy: typeof privacy }>({
  id: 'v2-privacy',
  hosts: { privacy },
  maxSteps: 20,
  state: () => ({ mic: 'not-determined', calls: [] }),
  choices: () => [
    ...(['granted', 'restricted', 'denied', 'not-determined', 'unknown'] as const).map(status => choice({ op: 'change', status })),
    choice({ op: 'list' }, 3), choice({ op: 'open' }, 4), choice({ op: 'navigate' }),
    choice({ op: 'foreign' }), choice({ op: 'invalid' }),
  ],
  act({ hosts, state }, action) {
    hosts.privacy.send(action);
    switch (action.op) {
      case 'change': state.mic = action.status; state.calls = []; break;
      case 'list':
        state.calls = ['access:false', 'screen', 'microphone', 'accessibility:granted', 'screen:unknown', 'microphone:' + state.mic];
        break;
      case 'open':
        state.calls = state.mic === 'not-determined' ? ['microphone', 'prompt:microphone']
          : ['microphone', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', 'restricted:' + (state.mic === 'restricted')];
        break;
      case 'invalid': state.calls = ['Error: 未知的权限类型']; break;
      default: state.calls = ['Error: 无效的权限请求'];
    }
  },
  check(w) {
    expect(w.snapshots.privacy, 'only-explicit-trusted-first-request-prompts').toEqual(w.state.calls);
  },
});
