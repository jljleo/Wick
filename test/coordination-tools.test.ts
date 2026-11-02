import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createCoordinationTools } from '../src/coordination-tools.ts';
import type { PeerAction } from '../src/agent-contract.ts';

test('协作工具只转交配置ID和有界要求，拒绝跨任务或工具权限注入', async () => {
  const seen: PeerAction[] = [], definitionId = randomUUID(), sessionId = randomUUID(), runId = randomUUID();
  const tools = createCoordinationTools(async action => {
    seen.push(action);
    return action.kind === 'list' ? { kind: 'agents', agents: [{ id: definitionId, title: 'Research', status: 'idle' }] }
      : { kind: 'reply', agentId: sessionId, runId, text: '已完成来源核对' };
  });
  const list = tools.find(tool => tool.name === 'list_agents')!, request = tools.find(tool => tool.name === 'request_agent')!;
  await list.execute('list', {}, undefined, undefined, undefined as never);
  const result = await request.execute('request', { definitionId, message: '  核对公开来源  ' }, undefined, undefined, undefined as never);
  assert.deepEqual(seen, [{ kind: 'list' }, { kind: 'delegate', definitionId, message: '核对公开来源' }]);
  assert.match(JSON.stringify(result.content), /已完成来源核对/);
  for (const extra of [{ taskId: randomUUID() }, { toolIds: ['browser'] }, { model: 'other' }]) {
    await assert.rejects(request.execute('bad', { definitionId, message: 'request', ...extra }, undefined, undefined, undefined as never));
  }
  await assert.rejects(request.execute('empty', { definitionId, message: ' ' }, undefined, undefined, undefined as never));
  assert.equal(seen.length, 2);
});
