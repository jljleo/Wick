import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fauxProvider } from '@earendil-works/pi-ai';
import { residentWorker } from '../src/pi/resident-worker.ts';
import { residentInputSchema } from '../src/core/agent-protocol.ts';
import { readSavedSessionUsage } from '../src/storage/saved-session-usage.ts';
import { residentProcess } from '../src/pi/resident-process.ts';
import { createPiRuntime, piCatalog, selectChatGPTModels } from '../src/pi/pi-agent.ts';
import type { PiChannel } from '../src/pi/pi-host.ts';
import type { AgentOpen, PromptImage } from '../src/core/agent-contract.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const images = Array.from({ length: 5 }, () => ({ data: png, mimeType: 'image/png' as const }));

test('模型目录从 pi-ai 原生 input 计算视觉能力并保留账号目录字段', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-catalog-image-'));
  const directory = join(root, 'pi');
  try {
    const runtime = await createPiRuntime(directory);
    const faux = fauxProvider({
      provider: 'fixture',
      models: [
        { id: 'text-model', name: 'Text', input: ['text'] },
        { id: 'vision-model', name: 'Vision', input: ['text', 'image'] },
      ],
    });
    runtime.registerNativeProvider(faux.provider);
    await runtime.refresh({ allowNetwork: false });
    const catalog = await piCatalog(runtime, AbortSignal.timeout(5000), fetch, { allowNetwork: false });
    const models = catalog.find(provider => provider.id === 'fixture')?.models;
    assert.deepEqual(models?.map(model => [model.id, model.supportsImage]), [
      ['text-model', false],
      ['vision-model', true],
    ]);

    const sdkModels = models!;
    assert.equal(selectChatGPTModels({
      models: [{ slug: 'vision-model', display_name: 'Account Vision', visibility: 'list' }],
    }, sdkModels)[0]?.supportsImage, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('B3：打开失败后关闭只触发一次退出', async () => {
  const outputs: Array<{ kind: string }> = [];
  let exits = 0;
  const worker = residentWorker(
    message => outputs.push(message as { kind: string }),
    () => { exits += 1; },
    async () => { throw new Error('open failed'); },
  );
  await worker.receive({
    kind: 'agent_open',
    input: {
      agentId: randomUUID(), cwd: tmpdir(), directory: tmpdir(), sessionDirectory: tmpdir(),
      sessionFile: null, instructions: '',
      settings: { provider: 'fixture', model: 'text', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    },
  });
  assert.equal(outputs.some(message => message.kind === 'agent_error'), true);
  assert.equal(exits, 1);
  await worker.receive({ kind: 'agent_close' });
  assert.equal(exits, 1, '关闭幂等：已经退出的 worker 不得重复退出');
});

test('residentProcess 与 residentWorker 完整透传五张图片、阅后即焚标记和纯文本轮次', async () => {
  const runs: Array<{ text: string; runtimeContext?: string; images?: PromptImage[]; ephemeralImages?: boolean }> = [];
  let listener: ((message: unknown) => void) | undefined;
  let exitListener: ((code: number | null) => void) | undefined;
  let spawnListener: ((pid: number) => void) | undefined;
  let disposed = false;
  const worker = residentWorker(message => listener?.(structuredClone(message)), () => exitListener?.(0), async () => ({
    sessionFile: join(tmpdir(), 'loopback-session.jsonl'),
    async run(request) {
      runs.push({ text: request.text, runtimeContext: request.runtimeContext, images: request.images, ephemeralImages: request.ephemeralImages });
      return { text: 'loopback-ok' };
    },
    async close() {},
  }));
  const channel: PiChannel = {
    send(message) { void worker.receive(structuredClone(message)); },
    onMessage(value) { listener = value; },
    onExit(value) { exitListener = value; },
    onSpawn(value) { spawnListener = value; },
    kill() { if (!disposed) { disposed = true; exitListener?.(0); } },
  };
  const input: AgentOpen = {
    agentId: randomUUID(), cwd: tmpdir(), directory: tmpdir(), sessionDirectory: tmpdir(),
    sessionFile: null, instructions: '',
    settings: { provider: 'fixture', model: 'vision', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
  };
  const process = residentProcess(channel, input, () => {});
  queueMicrotask(() => spawnListener?.(4242));
  await process.ready;
  const multi = await process.run({
    id: randomUUID(), text: '五张图片', runtimeContext: '<runtime_context>状态</runtime_context>', images, ephemeralImages: true,
    signal: new AbortController().signal, onEvent: () => {},
    onPeerAction: async () => { throw new Error('unexpected peer request'); },
  });
  assert.equal(multi.text, 'loopback-ok');
  const largestImage = {
    data: Buffer.alloc(32 * 1024 * 1024).toString('base64'),
    mimeType: 'image/png' as const,
  };
  const largest = await process.run({
    id: randomUUID(), text: '32 MiB 原图', images: [largestImage], ephemeralImages: true,
    signal: new AbortController().signal, onEvent: () => {},
    onPeerAction: async () => { throw new Error('unexpected peer request'); },
  });
  assert.equal(largest.text, 'loopback-ok');
  const plain = await process.run({
    id: randomUUID(), text: '纯文本',
    signal: new AbortController().signal, onEvent: () => {},
    onPeerAction: async () => { throw new Error('unexpected peer request'); },
  });
  assert.equal(plain.text, 'loopback-ok');
  assert.deepEqual(runs, [
    { text: '五张图片', runtimeContext: '<runtime_context>状态</runtime_context>', images, ephemeralImages: true },
    { text: '32 MiB 原图', runtimeContext: undefined, images: [largestImage], ephemeralImages: true },
    { text: '纯文本', runtimeContext: undefined, images: undefined, ephemeralImages: undefined },
  ]);
  assert.equal(residentInputSchema.safeParse({
    kind: 'agent_turn', runId: randomUUID(), text: '超长 base64', maxTurns: 16,
    images: [{ ...largestImage, data: `${largestImage.data}A` }],
  }).success, false);
  assert.equal(residentInputSchema.safeParse({
    kind: 'agent_turn', runId: randomUUID(), text: '等长但解码超限', maxTurns: 16,
    images: [{ ...largestImage, data: Buffer.alloc(32 * 1024 * 1024 + 1).toString('base64') }],
  }).success, false, 'base64 等长时仍须按解码后的原始字节拒绝');
  const closing = process.close();
  queueMicrotask(() => channel.kill());
  await closing;
});

test('真实 Worker 被 SIGKILL 时临时图片仍从未写入 JSONL', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-ephemeral-crash-'));
  const cwd = join(root, 'repo');
  await mkdir(cwd);
  const fixture = fileURLToPath(new URL('./fixtures/ephemeral-worker-crash.ts', import.meta.url));
  const child = fork(fixture, [root]);
  const nextMessage = (kind: string) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const timeout = setTimeout(() => { child.off('message', listen); reject(new Error(`等待 ${kind} 超时`)); }, 10000);
    const listen = (raw: unknown) => {
      if (!raw || typeof raw !== 'object' || !('kind' in raw) || raw.kind !== kind) return;
      clearTimeout(timeout); child.off('message', listen); resolve(raw as Record<string, unknown>);
    };
    child.on('message', listen);
  });
  try {
    const fixtureReady = nextMessage('fixture-ready');
    await fixtureReady;
    const agentId = randomUUID();
    const ready = nextMessage('agent_ready');
    child.send({ kind: 'agent_open', input: {
      agentId, cwd, directory: join(root, 'pi'), sessionDirectory: join(root, 'sessions'), sessionFile: null,
      instructions: '', settings: { provider: 'faux', model: 'vision', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    } });
    const opened = await ready;
    const sessionFile = String(opened.sessionFile);
    const started = nextMessage('ephemeral-request-started');
    child.send({ kind: 'agent_turn', runId: randomUUID(), text: '强杀期间的临时图片', maxTurns: 16,
      images: [{ data: png, mimeType: 'image/png' }], ephemeralImages: true });
    await started;
    assert.equal((await readFile(sessionFile, 'utf8')).includes(png), false, '强杀前模型处理中也不得落盘');
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
    const persisted = await readFile(sessionFile, 'utf8');
    assert.equal(persisted.includes(png), false, 'finally 不运行也不能泄露 base64');
    assert.ok(persisted.includes('[图片仅当轮内存发送，未落盘保存]'));
    await readSavedSessionUsage({ agentId, cwd, sessionDirectory: join(root, 'sessions'), sessionFile });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
});
