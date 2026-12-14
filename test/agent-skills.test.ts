import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PeerAction, PeerResult } from '../src/core/agent-contract.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { SkillCapability } from '../src/local/skill-capability.ts';
import { SkillRegistry } from '../src/local/skill-registry.ts';
import {
  BUILTIN_SKILL_CATALOG, createSkillTool, getAgentSkill, listAgentSkills,
} from '../src/pi/agent-skills.ts';
import { fixture, FakeRuntime } from './agent-fixture.ts';

const document = (fields: Record<string, string>, body = '技能正文。') =>
  `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n\n${body}\n`;

async function writeSkill(root: string, slug: string, fields: Record<string, string>, body?: string) {
  const directory = join(root, slug);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'SKILL.md'), document(fields, body));
  return directory;
}

async function registryFixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-skill-capability-'));
  const data = join(root, 'data');
  const local = join(data, 'skills');
  await mkdir(local, { recursive: true });
  const preferences = new LocalCapabilitiesPreferences(data);
  const registry = new SkillRegistry({ dataDirectory: data, preferences });
  return { root, data, local, preferences, registry, close: () => rm(root, { recursive: true, force: true }) };
}

function run(overrides: Partial<CapabilityRun> = {}): CapabilityRun {
  return {
    session: { sessionId: randomUUID(), directory: '/tmp' },
    runId: randomUUID(),
    role: 'task',
    signal: new AbortController().signal,
    active: () => true,
    ...overrides,
  };
}

test('内置技能目录保持 4 个只读基线，摘要不含正文或路径', () => {
  const catalog = listAgentSkills();
  assert.deepEqual(catalog.map(skill => skill.id), ['browser-use', 'research', 'review', 'planning']);
  assert.deepEqual(catalog, BUILTIN_SKILL_CATALOG.map(({ id, name, description }) => ({ id, name, description })));
  assert.deepEqual(getAgentSkill('research')?.id, 'research');
  assert.equal(getAgentSkill('missing'), null);
  assert.ok(catalog.every(skill => !('content' in skill) && !('path' in skill)));
  assert.ok(BUILTIN_SKILL_CATALOG.every(skill => !skill.content.includes('Browser Agent')));
  catalog[0]!.name = 'changed';
  assert.notEqual(listAgentSkills()[0]!.name, 'changed');
});

test('load_skill 工具是技能能力代理：透传 skillId/resourcePath、拒绝额外字段并可中止', async () => {
  const calls: PeerAction[] = [];
  const invoke = async (action: PeerAction): Promise<PeerResult> => {
    calls.push(action);
    return { kind: 'capability', ok: true, data: { skillId: 'research', content: '正文' } };
  };
  const tool = createSkillTool(invoke);
  const execute = (input: Record<string, unknown>, signal?: AbortSignal) =>
    tool.execute('skill', input, signal, undefined, undefined as never);

  const result = await execute({ skillId: 'research', resourcePath: 'references/guide.md' });
  const block = result.content[0];
  assert.equal(block?.type, 'text');
  assert.equal(JSON.parse(block.text).data.content, '正文');
  assert.deepEqual(calls, [{
    kind: 'capability', capability: 'skill',
    action: { skillId: 'research', resourcePath: 'references/guide.md' },
  }]);

  const failing = createSkillTool(async () => ({
    kind: 'capability', ok: false, error: { code: '403', message: '该技能已被禁用。' },
  }));
  const failed = await failing.execute('skill', { skillId: 'review' }, undefined, undefined, undefined as never);
  assert.equal(failed.isError, true);
  assert.match(failed.content[0]?.type === 'text' ? failed.content[0].text : '', /该技能已被禁用/);

  await assert.rejects(execute({ skillId: 'research', path: '/tmp/secret' }));
  await assert.rejects(execute({ skillId: 'research', toolIds: ['browser'] }));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(execute({ skillId: 'research' }, controller.signal));
});

test('SkillCapability 只在 Task 加载已启用技能，返回正文、资料清单与截断结果', async () => {
  const f = await registryFixture();
  try {
    const skillDir = await writeSkill(f.local, 'guide', { name: '资料技能', description: '带参考资料。' });
    await mkdir(join(skillDir, 'references'), { recursive: true });
    await writeFile(join(skillDir, 'references', 'guide.md'), '引用资料正文。');
    await writeSkill(f.local, 'secret', { name: '禁用技能', description: '随后被禁用。' });
    await f.registry.refresh();
    await f.registry.setEnabled('secret', false);
    const capability = new SkillCapability({
      registry: f.registry,
      isHomeSession: sessionId => sessionId === 'home-session',
    });

    const loaded = await capability.execute(run(), { skillId: 'guide' });
    assert.equal(loaded.error, undefined);
    assert.equal(loaded.event, null);
    const data = loaded.data as { content: string; resources: string[]; name: string };
    assert.equal(data.name, '资料技能');
    assert.match(data.content, /技能正文/);
    assert.deepEqual(data.resources, ['references/guide.md']);

    const resource = await capability.execute(run(), { skillId: 'guide', resourcePath: 'references/guide.md' });
    assert.equal((resource.data as { content: string }).content, '引用资料正文。');
    await assert.rejects(capability.execute(run(), { skillId: 'guide', resourcePath: '../secret.txt' }), /相对路径/);
    await assert.rejects(capability.execute(run(), { skillId: 'secret' }), /已.*禁用/);
    await assert.rejects(capability.execute(run({ role: 'home' }), { skillId: 'guide' }), /专属对话/);
    await assert.rejects(capability.execute(run(), { skillId: 'missing' }), /找不到该技能/);
    await assert.rejects(capability.execute(run(), { skillId: 'guide', path: '/tmp/x' }), /无效/);

    const taskContext = capability.runtimeContext('task-session');
    assert.match(String(taskContext), /guide/);
    assert.match(String(taskContext), /资料技能/);
    assert.doesNotMatch(String(taskContext), /secret/);
    assert.equal(capability.runtimeContext('home-session'), null);

    // 技能只返回说明文本，不携带任何工具、授权或审批字段。
    assert.deepEqual(Object.keys(data).sort(), ['content', 'description', 'name', 'resources', 'skillId']);
  } finally { await f.close(); }
});

test('Workbench 只在 Task 注入已启用技能目录并代理 load_skill，Home 与禁用技能均 403', async () => {
  const f = await registryFixture();
  const runtime = new FakeRuntime();
  try {
    const skillDir = await writeSkill(f.local, 'guide', { name: '资料技能', description: '带参考资料。' });
    await mkdir(join(skillDir, 'references'), { recursive: true });
    await writeFile(join(skillDir, 'references', 'guide.md'), '引用资料正文。');
    await writeFile(join(f.root, 'outside.txt'), '外部秘密。');
    await symlink(join(f.root, 'outside.txt'), join(skillDir, 'escape.md'));
    await writeSkill(f.local, 'secret', { name: '禁用技能', description: '不出现在目录中。' });
    await f.registry.refresh();
    await f.registry.setEnabled('secret', false);

    const taskContexts: string[] = [];
    const homeContexts: string[] = [];
    let taskPeerResult: PeerResult | null = null;
    let taskError: Error | null = null;
    const homeErrors: Error[] = [];
    runtime.onRun = async (turn, agent) => {
      if (agent.role === 'home') {
        homeContexts.push(turn.runtimeContext ?? '');
        await turn.onPeerAction({ kind: 'capability', capability: 'skill', action: { skillId: 'guide' } })
          .catch(error => { homeErrors.push(error as Error); });
        return { text: 'Home 完成。' };
      }
      taskContexts.push(turn.runtimeContext ?? '');
      await turn.onPeerAction({ kind: 'capability', capability: 'skill', action: { skillId: 'guide' } })
        .then(result => { taskPeerResult = result; })
        .catch(error => { taskError = error as Error; });
      await turn.onPeerAction({ kind: 'capability', capability: 'skill', action: { skillId: 'secret' } })
        .catch(() => {});
      return { text: 'Task 完成。' };
    };
    const fixtureRoot = await fixture(runtime, 600000, { skills: f.registry });
    try {
      await fixtureRoot.lead.sendTaskMessage({ taskId: fixtureRoot.task.id, text: '读取技能' });
      await fixtureRoot.lead.wait(fixtureRoot.sessionId);
      assert.equal(taskError, null);
      assert.equal((taskPeerResult as PeerResult | null)?.kind, 'capability');
      assert.equal((taskPeerResult as { ok?: boolean } | null)?.ok, true);
      assert.match(taskContexts.join('\n'), /guide/);
      assert.match(taskContexts.join('\n'), /资料技能/);
      assert.doesNotMatch(taskContexts.join('\n'), /禁用技能/);
      assert.doesNotMatch(taskContexts.join('\n'), /secret/);

      await fixtureRoot.lead.sendHomeMessage({ text: '你好' });
      assert.match(homeErrors[0]?.message ?? '', /无权|专属对话/);
      assert.doesNotMatch(homeContexts.join('\n'), /资料技能|guide/);

      const participants = fixtureRoot.lead.getTask(fixtureRoot.task.id).task.participants;
      assert.ok(participants[0]?.skillIds.includes('guide'));
      assert.equal(participants[0]?.skillIds.includes('secret'), false);
      assert.deepEqual(fixtureRoot.lead.workspace().skills.map(skill => skill.id),
        ['browser-use', 'research', 'review', 'planning', 'guide']);
    } finally { await fixtureRoot.close(); }
  } finally { await f.close(); }
});
