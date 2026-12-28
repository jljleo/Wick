import assert from 'node:assert/strict';
import { control, isolated } from './controlled-electron.mjs';

const packaged = process.argv.includes('--packaged');
const owned = await isolated();
let app;
try {
  app = await owned.launch(packaged);
  await app.firstWindow();
  const version = await control(app, true);
  const result = await app.evaluate(async ({ app }) => {
    const fake = globalThis.fixture;
    const { mkdirSync, readFileSync, readdirSync, writeFileSync } = process.getBuiltinModule('node:fs');
    const { join } = process.getBuiltinModule('node:path');
    const { randomUUID } = process.getBuiltinModule('node:crypto');
    const { openModels } = await fake.load('models');
    const { homeProcess } = await fake.load('home-process');
    const { bindHomeModel } = await fake.load('model-service');
    const folder = join(app.getPath('userData'), 'isolated-home');
    mkdirSync(folder);
    const models = await openModels(folder);
    await models.directory.login('anthropic', 'api_key', { prompt: async () => fake.key, notify() {} });
    await models.select({ providerId: 'anthropic', modelId: 'claude-sonnet-4-6', thinkingLevel: 'off' });
    const home = randomUUID();
    const runId = randomUUID();
    const calls = [], requests = [], events = [], measured = [], payloads = [];
    fake.observe = data => payloads.push(JSON.stringify(data));
    fake.usage = { input_tokens: 60000, output_tokens: 2, total_tokens: 60002 };
    const effects = {
      sent: r => calls.push(r.kind), usage: (r, u) => measured.push([r.kind, u.totalTokens]), changed() {},
    };
    let lease = bindHomeModel(models, runId, effects);
    let lost = false;
    const child = homeProcess(folder, {
      call: async (req, signal) => { requests.push(req); return lease.call(req, signal); },
      event: e => events.push(e), lost: () => { lost = true; },
    });
    const wait = async test => {
      for (let i = 0; i < 600; i++) {
        if (test()) return;
        if (lost) throw new Error('Home exited');
        await new Promise(r => setTimeout(r, 10));
      }
      throw new Error('Home did not respond ' + JSON.stringify({ calls, events: events.map(e => e.type) }));
    };
    try {
      const before = await child.prepare({ home, required: false, pending: [], published: [] });
      const cwd = join(folder, 'home');
      writeFileSync(join(cwd, 'AGENTS.md'), 'PROJECT_SENTINEL');
      fake.hold = 'inference';
      const inputs = ['/login', '/skill:abc 苹果' + '甲'.repeat(2300), '同样', '同样'].map(text => ({ id: randomUUID(), text }));
      child.send({ type: 'start', runId, input: inputs[0], spec: lease.spec });
      await wait(() => fake.release);
      for (const input of inputs.slice(1)) child.send({ type: 'add', runId, input });
      fake.hold = undefined;
      fake.release();
      await wait(() => events.some(e => e.type === 'answer' && e.answer.inputs.length === 4) || events.some(e => e.type === 'failure'));
      const answer = events.at(-1).answer;
      if (!answer) throw new Error(events.at(-1).error);
      const last = requests.at(-1);
      lease.cancel();
      const published = [{ ...answer, users: inputs.map(i => i.text) }];
      const ready = await child.prepare({ home, required: true, pending: [], published });
      const next = randomUUID();
      const input = { id: randomUUID(), text: '继续' + '乙'.repeat(750) };
      const limited = { ...models, directory: { ...models.directory,
        model: choice => ({ ...models.directory.model(choice), contextWindow: 4000 }),
      } };
      lease = bindHomeModel(limited, next, effects);
      child.send({ type: 'start', runId: next, input, spec: lease.spec });
      await wait(() => events.some(e => (e.answer?.runId ?? e.runId) === next));
      const second = events.at(-1).answer;
      if (!second) throw new Error(events.at(-1).error);
      published.push({ ...second, users: [input.text] });
      await child.prepare({ home, required: true, pending: [], published });
      const file = readdirSync(cwd).find(f => f.endsWith('.jsonl'));
      const data = readFileSync(join(cwd, file), 'utf8');
      const childPid = child.pid();
      return {
        ...{ before: before.before.kind, after: ready.before.kind }, separate: !!childPid && childPid !== process.pid,
        leaks: /fixture-|synthetic-|PROJECT_SENTINEL|apiKey|Bearer/.test(data + JSON.stringify([requests, lease.spec])) ||
          /PROJECT_SENTINEL|\/Users\/|\/private\/|fixture-|synthetic-/.test(payloads.join('')),
        measured, automaticHandoff: calls.at(-2) === 'handoff' && calls.at(-1) === 'answer' &&
          payloads.at(-2).includes('交接摘要') && payloads.at(-2).includes('未发布候选') &&
          payloads.at(-1).includes('此前对话的交接摘要') && !payloads.at(-1).includes('甲甲甲') &&
          data.includes('"type":"compaction"') && data.includes(second.entry),
        messages: last.messages.filter(m => m.role === 'user').map(m => inputs.findIndex(i => i.text === m.text)),
        order: answer.inputs.map(x => inputs.findIndex(i => i.id === x.id)), sameAnswer: answer.text === 'OK',
        stored: data.includes(answer.entry), calls, sse: fake.wire.every(w => w.loopback && w.sse && w.authMatched),
        wire: fake.wire.length, lost,
      };
    } finally { lease.cancel(); await child.close(); }
  });
  assert.equal(result.separate, true);
  assert.equal(result.before, 'unwritten');
  assert.equal(result.after, 'leaf');
  assert.equal(result.lost || result.leaks, false);
  assert.deepEqual(result.order, [0,1,2,3]);
  assert.deepEqual(result.messages, [0,1,2,2]);
  assert.ok(result.sameAnswer && result.stored && result.sse && result.wire >= 2);
  assert.equal(result.calls.length, result.wire);
  assert.deepEqual(result.calls, ['answer', 'answer', 'handoff', 'answer']);
  assert.ok(result.automaticHandoff);
  assert.deepEqual(result.measured, result.calls.map(kind => [kind, 60001]));
  await owned.verify();
  console.log(JSON.stringify({ ok: true, version, result }, null, 2));
} finally {
  await app?.close();
  await owned.cleanup();
}
