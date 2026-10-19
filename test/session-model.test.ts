import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PiHost } from '../src/pi-host.ts';
import type { SpawnPi } from '../src/pi-host.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';
import type { PiCatalog, PiWorkerInput } from '../src/pi-contract.ts';
import { resultSchema } from '../src/domain.ts';

const answer = resultSchema.parse({ kind: 'answer', title: '', message: '回答', questions: [], plan: null,
  evidence: [], findings: [], checks: [], diagram: { nodes: [], edges: [] } });
const catalog: PiCatalog = [
  { id: 'available', name: 'Available', configured: true, authTypes: ['api_key'],
    models: [{ id: 'session-model', name: 'Session model', thinkingLevels: ['medium', 'high'] }] },
  { id: 'disconnected', name: 'Disconnected', configured: false, authTypes: ['api_key'],
    models: [{ id: 'old-model', name: 'Old model', thinkingLevels: ['medium'] }] },
];

for (const defaultProvider of ['', 'disconnected']) {
  test(`session model executes independently of ${defaultProvider || 'empty'} global default`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codelead-session-model-'));
    const requests: PiWorkerInput[] = [];
    const spawn: SpawnPi = () => {
      let receive: (raw: unknown) => void = () => {};
      let exited: (code: number | null) => void = () => {};
      return {
        send: input => queueMicrotask(() => {
          requests.push(input);
          if (input.kind === 'inspect') receive({ kind: 'catalog', catalog });
          if (input.kind === 'run') receive({ kind: 'result', result: answer });
          receive({ kind: 'done' }); exited(0);
        }),
        onMessage: callback => { receive = callback; }, onExit: callback => { exited = callback; },
        onSpawn: () => {}, kill: () => {},
      };
    };
    const host = new PiHost({ directory, spawn, busy: () => false });
    try {
      await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...defaultPiSettings(),
        provider: defaultProvider, model: defaultProvider ? 'old-model' : '' }));
      await host.load();
      assert.equal(host.snapshot().available, false);
      const request = { kind: 'analysis' as const, cwd: directory, runDirectory: directory, prompt: 'question',
        onEvent() {}, onSpawn() {}, signal: new AbortController().signal };
      assert.deepEqual(await host.run({ ...request,
        model: { provider: 'available', model: 'session-model', thinkingLevel: 'high' } }), answer);
      const run = requests.find(input => input.kind === 'run');
      assert.ok(run?.kind === 'run');
      assert.equal(run.settings.provider, 'available');
      assert.equal(run.settings.model, 'session-model');
      assert.equal(run.settings.thinkingLevel, 'high');
      assert.equal(host.snapshot().settings.provider, defaultProvider);
      const count = requests.length;
      await assert.rejects(host.run({ ...request,
        model: { provider: 'disconnected', model: 'old-model', thinkingLevel: 'medium' } }), /不可用/);
      await assert.rejects(host.run({ ...request,
        model: { provider: 'available', model: 'session-model', thinkingLevel: 'max' } }), /思考等级/);
      await assert.rejects(host.run(request), /不可用/);
      assert.equal(requests.length, count, 'invalid selections must not launch a worker or fall back');
    } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
  });
}
