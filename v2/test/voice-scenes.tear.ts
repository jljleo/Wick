import { choice, expect, host, test } from '@anomaly/tear/mbt';
import type { Message } from '@earendil-works/pi-ai';
import { createWindowRun } from '../pi/voice-windows.ts';
import type { ModelRequest, Transcript } from '../core/home-protocol.ts';
import { createVoiceScenes } from '../main/voice-scenes.ts';
import { privacyHandlers } from '../main/privacy.ts';

type Action = 'burst' | 'send' | 'fail' | 'cancel' | 'view' | 'begin' | 'next' | 'clear' | 'compact' | 'revoke' | 'restore';
type Recall = { images: readonly string[]; rejected: readonly string[]; existing: readonly string[]; limit: boolean };
type Snapshot = { recall: Recall[]; frames: string[]; current: string | null; attached: (readonly string[])[]; denied: boolean };
type State = Snapshot & { granted: boolean; count: number; liveSlots: string[]; approved: string[][]; round: number };

function targets(count: number) {
  const id = (n: number) => 'S' + Math.max(1, n);
  return [[id(count), 'S1', id(count - 1), id(count - 2), id(count - 3)],
    [id(count - 1), id(count - 3), id(count - 4), id(count - 5)], [id(count - 6)]];
}

const empty = (): Snapshot => ({ recall: [], frames: [], current: null, attached: [], denied: false });
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model = { api: 'openai-completions', providerId: 'openai', modelId: 'gpt-4.1',
  contextWindow: 100000, maxTokens: 4096, cost };

function fixture() {
  let snapshot = empty();
  let count = 0;
  let granted = true;
  let boundary = 0;
  let definition: string | undefined;
  let data: string | undefined;
  let latestInputs: ModelRequest['inputs'] = [];
  let latestRun = 'initial';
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
    const inputs = latestInputs.length ? latestInputs : [{ id: 'ask', entry: 'anchor' + boundary }];
    return { runId: latestRun, kind: 'answer', requestId: 'request', inputs,
      messages: inputs.map(({ entry }) => ({ role: 'user', text: '对比', entry })) };
  }

  function start() {
    const run = createWindowRun(model);
    let turn = request();
    let round = 0;
    const history: Message[] = turn.inputs.map(() => ({ role: 'user', content: '对比', timestamp: 0 }));
    return {
      runId: turn.runId,
      steer(id: string) {
        const entry = 'e' + id;
        turn = { ...turn, inputs: [...turn.inputs, { id, entry }],
          messages: [...turn.messages, { role: 'user', text: '补充', entry }] };
        history.push({ role: 'user', content: '补充', timestamp: 0 });
      },
      async advance() {
        const step = await run.project(book.open(turn), turn, { messages: [...history] });
        if (!step) throw new Error('missing-step');
        step.check();
        const schema = JSON.stringify(step.context.tools);
        definition ??= schema;
        if (!schema || schema !== definition) throw new Error('changed-tool');
        const live = step.context.messages.flatMap(m => m.role === 'user' && Array.isArray(m.content)
          ? m.content.filter(c => c.type === 'image').map(c => c.data) : []);
        const results = step.context.messages.filter(m => m.role === 'toolResult');
        snapshot.attached = [live, ...results.map(m => m.content.filter(c => c.type === 'image').map(c => c.data))];
        if (!round) snapshot.recall.push({ images: live, rejected: [], existing: [], limit: false });
        const ids = targets(count)[round];
        if (!ids) return true;
        const id = 'call' + round++;
        const name = 'view_screen';
        const args = { ids };
        const content = [{ type: 'toolCall' as const, name, id, arguments: args }];
        step.begin(content);
        const result = await run.execute({ type: 'tool', callId: id, runId: turn.runId, turnId: turn.requestId,
          toolCallId: id, name, args });
        const pair: Transcript = [{ role: 'assistant', content },
          { role: 'toolResult', toolCallId: id, toolName: name, ...result }];
        history.push({ role: 'assistant', api: model.api, provider: 'openai', model: 'gpt-4.1',
          content, usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } }, stopReason: 'toolUse', timestamp: 0 },
          { role: 'toolResult', toolCallId: id, toolName: name, ...result, timestamp: 0 });
        turn = { ...turn, messages: turn.messages.concat(pair), requestId: id };
        const limit = result.content.some(c => c.text.includes('次数上限'));
        const images = ids.filter((code, i) => result.content[i]?.text === '屏幕截图 ' + code);
        const rejected = ids.filter((code, i) => limit || result.content[i]?.text !== '屏幕截图 ' + code);
        const existing = ids.filter((_, i) => result.content[i]?.text.includes('已在当前上下文'));
        if (result.isError !== !images.length) throw new Error('wrong-result-status');
        snapshot.recall.push({ images, rejected, existing, limit });
        return false;
      },
    };
  }
  let active: ReturnType<typeof start> | undefined;
  return {
    async apply(action: Action) {
      snapshot = empty();
      switch (action) {
        case 'burst':
        case 'send':
        case 'fail': {
          for (let i = 0; i < (action === 'burst' ? 34 : 1); i++) {
            const id = String(++count);
            latestInputs = [...(active ? latestInputs : []), { id, entry: 'e' + id }];
            latestRun = active?.runId ?? 'run-' + count;
            data = action === 'fail' ? undefined : 'S' + id;
            const token = book.begin();
            if (token) book.attach(token, id, latestRun, count);
            active?.steer(id);
          }
          break;
        }
        case 'cancel': {
          data = 'cancelled';
          const token = book.begin();
          if (token) book.discard(token);
          break;
        }
        case 'clear': book.clear(); break;
        case 'compact': latestRun = 'anchor-' + ++boundary; latestInputs = []; break;
        case 'revoke': granted = false; break;
        case 'restore': granted = true; break;
        case 'begin':
        case 'next':
        case 'view': {
          active ??= start();
          try {
            do {
              if (await active.advance()) { active = undefined; break; }
            } while (action === 'view');
          } catch (error) {
            if (!(error instanceof Error && error.message === 'denied')) throw error;
            snapshot.denied = true;
            active = undefined;
          }
        }
      }
      const view = book.open(request())!;
      snapshot.current = (await view.current())?.code ?? null;
      snapshot.frames = Array.from({ length: count }, (_, i) => 'S' + (i + 1)).filter(view.valid);
    },
    observe: () => snapshot,
  };
}

const windows = host<ReturnType<typeof fixture>, Action, void, Snapshot>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(),
});

function advance(s: State, revoked: boolean) {
  if (!s.round) {
    s.approved = [];
    s.recall.push({ images: s.current ? [s.current] : [], rejected: [], existing: [], limit: false });
  } else if (revoked) {
    s.denied = true;
    s.round = 0;
    return;
  }
  s.attached = [s.current ? [s.current] : [], ...s.approved.map(ids => ids.filter(id => s.frames.includes(id)))];
  const attached = new Set(s.attached.flat());
  const ids = targets(s.count)[s.round];
  if (!ids) { s.round = 0; return; }
  const limit = s.round++ === 2;
  const images: string[] = [], rejected: string[] = [];
  const existing = limit ? [] : ids.filter(id => attached.has(id));
  for (const id of ids) {
    if (!limit && s.frames.includes(id) && !attached.has(id) && !images.includes(id) && images.length < 2) images.push(id);
    else rejected.push(id);
  }
  s.approved.push(images);
  s.recall.push({ images, rejected, existing, limit });
}

export default test<Action, State, { windows: typeof windows }>({
  id: 'v2-voice-scenes', hosts: { windows }, maxSteps: 64,
  state: () => ({ ...empty(), granted: true, count: 0, liveSlots: [], approved: [], round: 0 }),
  choices({ state: s }) {
    if (s.round) return s.granted
      ? [choice<Action>('next', 5), choice<Action>('send', 3), choice<Action>('burst'), choice<Action>('revoke')]
      : [choice<Action>('next')];
    const choices = [choice<Action>('burst'), choice<Action>('send', 12), choice<Action>('view', 5),
      choice<Action>('clear'), choice<Action>('cancel'), choice<Action>('fail', 2), choice<Action>('revoke'),
      choice<Action>('restore'), choice<Action>('compact')];
    if (s.granted) choices.push(choice<Action>('begin', 5));
    return choices;
  },
  act({ hosts, state: s }, action) {
    hosts.windows.send(action);
    s.recall = [];
    s.attached = [];
    s.denied = false;
    if (action === 'view' || action === 'begin' || action === 'next') {
      do { advance(s, action === 'next' && !s.granted); } while (action === 'view' && s.round);
    }
    const sends = action === 'burst' ? 34 : action === 'send' || action === 'fail' ? 1 : 0;
    for (let i = 0; i < sends; i++) {
      s.count++;
      const id = 'S' + s.count;
      if (s.granted) {
        if (action !== 'fail') {
          s.frames.push(id);
          s.current = id;
        } else {
          s.current = null;
        }
        s.liveSlots.push(id);
        if (s.liveSlots.length > 32) {
          const evicted = s.liveSlots.shift()!;
          s.frames = s.frames.filter(f => f !== evicted);
          if (s.current === evicted) s.current = null;
        }
      }
    }
    if (action === 'revoke') s.granted = false;
    if (action === 'restore') s.granted = true;
    if (action === 'clear' || !s.granted) { s.frames = []; s.current = null; s.liveSlots = []; }
    if (action === 'compact') s.current = null;
  },
  check(w) {
    const { frames, current, recall, attached, denied } = w.state;
    expect(w.snapshots.windows, 'b1-current-and-32-slot-memory-invariants').toEqual({
      frames: [...frames], current, recall: [...recall], attached: [...attached], denied,
    });
  },
});
