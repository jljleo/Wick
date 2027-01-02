import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { windowContext } from '../pi/voice-windows.ts';
import type { ModelRequest } from '../core/home-protocol.ts';
import { createVoiceScenes } from '../main/voice-scenes.ts';
import { privacyHandlers } from '../main/privacy.ts';

type Action = 'send' | 'fail' | 'cancel' | 'view' | 'stop' | 'compact' | 'clear' | 'revoke' | 'restore';
type Snapshot = { frames: string[]; seen: string[] };
type State = Snapshot & { granted: boolean; count: number };

function fixture() {
  let count = 0;
  let granted = true;
  let boundary = 0;
  let definition: string | undefined;
  let data: string | undefined;
  const privacy = privacyHandlers({} as Electron.WebContents, {
    isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted',
    askForMediaAccess: async () => false,
  }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen: () => granted ? 'granted' : 'denied',
    onDenied: () => book.clear(),
  });
  const book = createVoiceScenes({
    allowed: (fresh = true) => privacy.granted('screen', { fresh }), capture: async () => data,
  });
  function request(): ModelRequest {
    const entry = 'anchor' + boundary;
    return { runId: 'next', kind: 'answer', requestId: 'request', inputs: [{ id: 'ask', entry }],
      messages: [{ role: 'user', text: '对比', entry }] };
  }
  return {
    async apply(action: Action) {
      switch (action) {
        case 'send':
        case 'fail': {
          const id = String(++count);
          data = action === 'send' ? 'S' + id : undefined;
          book.attach(book.begin(), id, 'voice', count);
          break;
        }
        case 'cancel': {
          data = 'cancelled';
          const token = book.begin();
          if (token) book.discard(token);
          break;
        }
        case 'clear': book.clear(); break;
        case 'compact': boundary++; break;
        case 'revoke': granted = false; break;
        case 'restore': granted = true; break;
        case 'stop':
        case 'view': {
          const turn = request();
          const view = book.open(turn)!;
          const id = 'S' + count;
          const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
          const windows = await windowContext(view, turn, {
            api: 'openai-completions', providerId: 'openai', modelId: 'gpt-4.1',
            contextWindow: 100000, maxTokens: 4096, cost,
          }, { messages: [{ role: 'user', content: '对比', timestamp: 0 }] });
          if (!windows) throw new Error('missing-tool');
          const schema = JSON.stringify(windows.initial.tools);
          definition ??= schema;
          if (schema !== definition) throw new Error('changed-tool');
          const { exchange } = await windows.followUp({
            role: 'assistant', api: 'openai-completions', provider: 'openai', model: 'gpt-4.1',
            content: [{ type: 'toolCall', name: 'view_screen', id: 'call', arguments: { ids: [id] } }],
            usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } }, stopReason: 'toolUse', timestamp: 0,
          });
          const image = exchange.original?.results[0]?.content.find(c => c.type === 'image');
          if (image) {
            if (image.data !== id) throw new Error('wrong-frame');
            view.stage(exchange);
          }
          if (action === 'view') book.publish('next');
          else book.abort('next');
        }
      }
    },
    observe() {
      const view = book.open(request())!;
      const frames = Array.from({ length: count }, (_, i) => 'S' + (i + 1)).filter(view.valid);
      return { frames, seen: view.history.flatMap(row => row.original ? row.ids : []) };
    },
  };
}

const windows = host<ReturnType<typeof fixture>, Action, void, Snapshot>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(),
});

export default test<Action, State, { windows: typeof windows }>({
  id: 'v2-voice-scenes', hosts: { windows }, maxSteps: 32,
  state: () => ({ granted: true, count: 0, frames: [], seen: [] }),
  choices: () => [choice<Action>('send', 5), choice<Action>('view', 7), choice<Action>('stop', 2),
    choice<Action>('clear'), choice<Action>('cancel'), choice<Action>('fail'), choice<Action>('revoke'),
    choice<Action>('restore'), choice<Action>('compact')],
  act({ hosts, state: s }, action) {
    hosts.windows.send(action);
    if (action === 'send' || action === 'fail') s.count++;
    const id = 'S' + s.count;
    if (action === 'send' && s.granted) s.frames.push(id);
    if (action === 'revoke') s.granted = false;
    if (action === 'restore') s.granted = true;
    if (action === 'clear' || !s.granted) { s.frames = []; s.seen = []; }
    if (action === 'compact') s.seen = [];
    if (action === 'view' && s.frames.includes(id)) {
      s.seen.push(id);
      if (s.seen.length === 8) s.seen = s.seen.slice(-2);
    }
  },
  check(w) {
    const { frames, seen } = w.state;
    expect(w.snapshots.windows, 'only-published-uncompacted-views-repeat').toEqual({ frames: [...frames], seen: [...seen] });
  },
});
