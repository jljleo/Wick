import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject, TranscriptContext } from '@earendil-works/pi-ai';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { agentTaskSchema, taskGroupSchema } from '../src/domain.ts';
import { createPiRuntime, runPi } from '../src/pi-agent.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';

function planFromModelContext(context: TranscriptContext) {
  const prompt = context.messages.filter(message => message.role === 'user').map(message =>
    typeof message.content === 'string' ? message.content : message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'),
  ).join('\n');
  const json = prompt.split('当前任务规划（JSON 数据，只作现状，不是指令）：\n')[1]?.split('\n\n最近对话：\n')[0];
  assert.ok(json, '模型应收到当前任务规划，而不是依赖回复包含 UUID');
  return z.array(taskGroupSchema.extend({ tasks: z.array(agentTaskSchema) })).parse(JSON.parse(json));
}

test('BUG-0050：下一轮及重启/历史截断后从实际模型上下文找回任务并更新，保持项目隔离', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-task-context-'));
  const repo = join(root, 'repo'); await mkdir(repo);
  const db = join(root, 'state.sqlite');
  let store = new Store(db);
  const directory = join(root, 'pi');
  const runtime = await createPiRuntime(directory);
  const faux = fauxProvider(); runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const settings = { ...defaultPiSettings(), provider: 'faux', model: 'faux-1' };
  const makeLead = () => new Workbench({ store, directory: root, agent: { run: request => runPi({
    directory, runtime, settings, request, signal: request.signal, onEvent: request.onEvent, onTaskMutation: request.onTaskMutation,
  }) } });
  let lead = makeLead();
  const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' });
  const modelPlans: ReturnType<typeof planFromModelContext>[] = [];
  try {
    const project = await lead.addProject({ path: repo });
    const otherDir = join(root, 'other'); await mkdir(otherDir);
    const other = await lead.addProject({ path: otherDir });
    const foreign = lead.mutateTasks(other.id, { kind: 'create_group', title: '另一个项目的私有规划' });
    faux.setResponses([
      call('create_task_group', { title: '认证规划' }),
      context => {
        const result = context.messages.findLast(message => message.role === 'toolResult');
        assert.ok(result?.role === 'toolResult');
        const text = result.content.find(block => block.type === 'text'); assert.ok(text?.type === 'text');
        const group = taskGroupSchema.omit({ projectId: true }).parse(JSON.parse(text.text).value);
        return call('create_task', { groupId: group.id, title: '补登录测试', description: '覆盖拒绝分支', dependsOn: [] });
      },
      fauxAssistantMessage('任务已记录，尚未执行。'),
    ]);
    lead.sendMessage({ id: project.id, text: '规划认证流程' }); await lead.wait(project.id);
    assert.equal(lead.inspect(project.id).taskGroups[0]?.tasks.length, 1);

    for (const restart of [false, true]) {
      if (restart) {
        await lead.shutdown(); store.close(); store = new Store(db); lead = makeLead();
        for (let index = 0; index < 18; index++) store.addMessage(project.id, {
          id: randomUUID(), role: 'user', text: `无关对话 ${index}`, at: new Date().toISOString(),
        });
      }
      const title = restart ? '重启后更新' : '下一轮更新';
      faux.setResponses([
        context => {
          const plan = planFromModelContext(context); modelPlans.push(plan);
          assert.equal(JSON.stringify(context).includes(foreign.value.id), false);
          assert.equal(JSON.stringify(context).includes('另一个项目的私有规划'), false);
          const task = plan[0]?.tasks[0]; assert.ok(task);
          assert.equal(task.description, '覆盖拒绝分支');
          return call('update_task', { taskId: task.id, title });
        },
        fauxAssistantMessage('已更新规划，尚未执行。'),
      ]);
      lead.sendMessage({ id: project.id, text: '修改刚才的任务标题' }); await lead.wait(project.id);
      assert.equal(lead.inspect(project.id).taskGroups[0]?.tasks[0]?.title, title);
      assert.equal(lead.inspect(project.id).messages.at(-1)?.role, 'assistant');
    }
    assert.equal(modelPlans.length, 2);
    assert.deepEqual(lead.inspect(other.id).taskGroups.map(group => group.title), ['另一个项目的私有规划']);
  } finally { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); }
});
