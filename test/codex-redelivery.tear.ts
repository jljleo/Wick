import { assert, choice, expect, host, test } from '@anomaly/tear/mbt';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { CodexCoordinator } from '../src/codex/codex-coordinator.ts';
import { ExternalAgents } from '../src/codex/codex-settings.ts';
import type { CodexPort } from '../src/codex/codex-port.ts';
import { EXTERNAL_SCHEMA, ExternalSessionRecords } from '../src/storage/external-session-store.ts';
import { UserError } from '../src/storage/domain.ts';

type Act = { op: 'replay' | 'recover' | 'stop' | 'follow' | 'disconnect' | 'retry' | 'double' | 'stale' | 'wrongContext' };
type Snap = { sends: number; unique: number; records: number; retained: number; following: boolean; images: number };

class Harness {
  db = new DatabaseSync(':memory:');
  sends: string[] = [];
  images = 0;
  original = { dispatchId: randomUUID(), homeRunId: randomUUID(), projectPath: '/tmp/shop',
    title: '登录', userRawText: '修复登录', input: [{ type: 'image' as const, url: 'data:image/png;base64,AA==' }] };
  coordinator: CodexCoordinator;
  constructor() {
    this.db.exec(EXTERNAL_SCHEMA);
    const port: CodexPort = {
      async probeEnvironment() { return { version: 'test', loggedIn: true, desktopInstalled: false }; },
      connect: () => ({
        async startSession() { return { thread: { id: 'shop' } }; },
        async request() { return { thread: { id: 'shop', turns: [] } }; },
        sendTurn: async ({ clientUserMessageId, input }) => {
          this.sends.push(clientUserMessageId!);
          if (JSON.stringify(input) === JSON.stringify(this.original.input)) this.images++;
          throw new Error('lost acknowledgement');
        },
        rejectRequest() {}, respondApproval() {}, async close() {},
      }),
    };
    class Enabled extends ExternalAgents { override async requireEnabled() {} }
    this.coordinator = new CodexCoordinator(port, new Enabled('', port), new ExternalSessionRecords(this.db), () => {});
  }

  async act({ op }: Act) {
    const c = this.coordinator;
    const s = (await c.list())[0]!;
    const id = s.externalSessionId;
    if (op === 'replay') await c.start(this.original);
    else if (op === 'recover') await c.recover('shop', true);
    else if (op === 'disconnect') await c.disconnect();
    else if (op === 'stop' || op === 'follow') await c.setFollow(id, op === 'stop' ? 'stopped' : 'following');
    else {
      const d = op === 'stale' ? s.dispatches[0]! : s.dispatches.at(-1)!;
      const retry = () => c.retry({ externalSessionId: id, dispatchId: d.dispatchId, receiptState: 'unknown',
        withContext: (op === 'wrongContext' ? !d.withContext : d.withContext) || undefined });
      const results = await Promise.allSettled(op === 'double' ? [retry(), retry()] : [retry()]);
      for (const result of results) if (result.status === 'rejected' &&
        !(result.reason instanceof UserError && result.reason.status === 409)) throw result.reason;
    }
    return op;
  }

  async snapshot(): Promise<Snap> {
    const s = (await this.coordinator.list())[0]!;
    return { sends: this.sends.length, unique: new Set(this.sends).size, records: s.dispatches.length,
      retained: s.dispatches.filter(d => d.withContext).length, following: s.followState === 'following', images: this.images };
  }
}

const codex = host<Harness, Act, Act['op'], Snap>({
  async open() { const h = new Harness(); await h.coordinator.start(h.original); return h; },
  act: (h, action) => h.act(action),
  observe: h => h.snapshot(),
  async close(h) { await h.coordinator.disconnect(); h.db.close(); },
});

type State = { sends: number; following: boolean; context: boolean; images: number };
export default test<Act, State, { codex: typeof codex }>({
  id: 'codex-unknown-redelivery', maxSteps: 12, hosts: { codex },
  state: () => ({ sends: 1, following: true, context: true, images: 1 }),
  choices: () => (['replay','recover','stop','follow','disconnect','retry','double','stale','wrongContext'] as const)
    .map(op => choice<Act>({ op }, 1)),
  act(w, action) {
    const { op } = action;
    const s = w.state;
    if (op === 'stop' || op === 'follow') s.following = op === 'follow';
    if (op === 'stop' || op === 'disconnect') s.context = false;
    if (s.following && (op === 'retry' || op === 'double' || (op === 'stale' && s.sends === 1))) {
      s.sends++;
      if (s.context) s.images++;
    }
    w.hosts.codex.send(action);
  },
  check(w) {
    const a = w.snapshots.codex;
    expect(a.sends, 'only-confirmed-retries-send-once').toEqual(w.state.sends);
    assert(a.unique === a.sends && a.records === a.sends, 'one-ledger-row-per-send');
    expect(a.following, 'follow-state').toEqual(w.state.following);
    expect(a.images, 'original-image-only-while-retained').toEqual(w.state.images);
    expect(a.retained, 'never-revive-released-context').toEqual(Number(w.state.context));
  },
});
