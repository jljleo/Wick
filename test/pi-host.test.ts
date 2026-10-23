import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PiHost } from '../src/pi-host.ts';
import { defaultPiSettings, piWorkerInputSchema } from '../src/pi-contract.ts';
import type { PiWorkerOutput, PiWorkerInput } from '../src/pi-contract.ts';
import { taskGroupId, UserError } from '../src/domain.ts';

test('BUG-0039：实际 PiHost 发送可克隆且符合 worker Schema 的请求，保留事件与进程回调', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'codelead-host-'));
  const received: PiWorkerInput[] = [];
  const host = new PiHost({ directory, busy: () => false, spawn: () => {
    let message: (value: PiWorkerOutput) => void = () => {};
    let exit: (code: number) => void = () => {};
    return {
      send(raw) {
        const input = piWorkerInputSchema.parse(structuredClone(raw));
        received.push(input);
        queueMicrotask(() => {
          if (input.kind === 'inspect') message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: true,
            authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'] }] }] });
          if (input.kind === 'run') {
            message({ kind: 'event', event: { kind: 'message', text: '文本增量', exitCode: null } });
            message({ kind: 'result', result: { text: '完整回复' } });
          }
          message({ kind: 'done' }); exit(0);
        });
      },
      onMessage(listener) { message = listener; }, onExit(listener) { exit = listener; },
      onSpawn(listener) { queueMicrotask(() => listener(12345)); },
      kill() { queueMicrotask(() => exit(1)); },
    };
  } });
  try {
    await host.load();
    await host.configure({ ...defaultPiSettings(), provider: 'fixture', model: 'model' });
    const events: string[] = []; const pids: number[] = [];
    const result = await host.run({ kind: 'manager', cwd: directory, prompt: '问答', runDirectory: join(directory, 'run'),
      signal: new AbortController().signal, onEvent: event => events.push(event.text), onSpawn: pid => pids.push(pid),
      onTaskMutation: () => { throw new Error('BUG-0039 transport test must not request task mutations'); } });
    assert.equal(result.text, '完整回复');
    assert.deepEqual(events, ['文本增量']); assert.deepEqual(pids, [12345]);
    const run = received.find(input => input.kind === 'run');
    assert.ok(run?.kind === 'run');
    assert.deepEqual(Object.keys(run.request).sort(), ['cwd', 'kind', 'prompt', 'runDirectory']);
  } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
});

test('切片 b：PiHost 将 worker 任务请求交给可信主进程回调并回传结果', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'codelead-host-tasks-'));
  const requestId = randomUUID();
  const groupId = taskGroupId.parse(randomUUID());
  const received: PiWorkerInput[] = [];
  const host = new PiHost({ directory, busy: () => false, spawn: () => {
    let message: (value: PiWorkerOutput) => void = () => {};
    let exit: (code: number) => void = () => {};
    return {
      send(raw) {
        const input = piWorkerInputSchema.parse(structuredClone(raw));
        received.push(input);
        queueMicrotask(() => {
          if (input.kind === 'inspect') {
            message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: true,
              authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'] }] }] });
            message({ kind: 'done' }); exit(0); return;
          }
          if (input.kind === 'run') {
            message({ kind: 'task_request', requestId, mutation: { kind: 'create_group', title: '协议任务组' } });
            return;
          }
          if (input.kind === 'task_result') {
            assert.equal(input.requestId, requestId);
            assert.equal(input.result.ok, true);
            if (input.result.ok) assert.equal(input.result.value.value.id, groupId);
            message({ kind: 'result', result: { text: '任务组已记录，尚未执行。' } });
            message({ kind: 'done' }); exit(0);
          }
        });
      },
      onMessage(listener) { message = listener; }, onExit(listener) { exit = listener; },
      onSpawn(listener) { queueMicrotask(() => listener(54321)); },
      kill() { queueMicrotask(() => exit(1)); },
    };
  } });
  try {
    await host.load();
    await host.configure({ ...defaultPiSettings(), provider: 'fixture', model: 'model' });
    const mutations: unknown[] = [];
    const result = await host.run({
      kind: 'manager', cwd: directory, prompt: '规划任务', runDirectory: join(directory, 'run'),
      signal: new AbortController().signal, onEvent: () => {}, onSpawn: () => {},
      onTaskMutation: mutation => {
        mutations.push(mutation);
        return { entity: 'group', value: { id: groupId, title: '协议任务组', createdAt: 'now', updatedAt: 'now' } };
      },
    });
    assert.equal(result.text, '任务组已记录，尚未执行。');
    assert.deepEqual(mutations, [{ kind: 'create_group', title: '协议任务组' }]);
    assert.ok(received.some(input => input.kind === 'task_result'));
    const run = received.find(input => input.kind === 'run');
    assert.ok(run?.kind === 'run');
    assert.equal('projectId' in run.request, false);
  } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
});

for (const mode of ['sync', 'async'] as const) {
  test(`BUG-0049：任务回调 ${mode} 失败回传工具错误，不逃出消息监听器`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codelead-host-task-error-'));
    const requestId = randomUUID();
    const replies: PiWorkerInput[] = [];
    const escaped: unknown[] = [];
    const host = new PiHost({ directory, busy: () => false, spawn: () => {
      let message: (value: PiWorkerOutput) => void = () => {};
      let exit: (code: number) => void = () => {};
      const finish = () => {
        message({ kind: 'result', result: { text: '已处理工具错误' } });
        message({ kind: 'done' }); exit(0);
      };
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(structuredClone(raw));
          queueMicrotask(() => {
            if (input.kind === 'inspect') {
              message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: true,
                authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'] }] }] });
              message({ kind: 'done' }); exit(0);
            } else if (input.kind === 'run') {
              try { message({ kind: 'task_request', requestId, mutation: { kind: 'create_group', title: '测试' } }); }
              catch (error) { escaped.push(error); finish(); }
            } else if (input.kind === 'task_result') { replies.push(input); finish(); }
          });
        },
        onMessage(listener) { message = listener; }, onExit(listener) { exit = listener; }, onSpawn() {},
        kill() { queueMicrotask(() => exit(1)); },
      };
    } });
    try {
      await host.load();
      await host.configure({ ...defaultPiSettings(), provider: 'fixture', model: 'model' });
      const result = await host.run({ kind: 'manager', cwd: directory, prompt: '规划', runDirectory: join(directory, 'run'),
        signal: AbortSignal.timeout(2000), onEvent() {}, onSpawn() {},
        onTaskMutation() {
          if (mode === 'sync') throw new UserError('找不到该任务组。', 404);
          return Promise.reject(new Error('fixture-secret-must-not-leak'));
        },
      });
      assert.deepEqual(escaped, []);
      assert.deepEqual(replies, [{ kind: 'task_result', requestId, result: {
        ok: false, error: mode === 'sync' ? '找不到该任务组。' : '任务更新失败。',
      } }]);
      assert.equal(result.text, '已处理工具错误');
    } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
  });
}
