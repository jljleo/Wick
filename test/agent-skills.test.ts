import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkillTool, listAgentSkills, SKILL_CATALOG, getAgentSkill } from '../src/pi/agent-skills.ts';

test('静态技能只返回摘要，按绑定ID读取且不接受路径或权限参数', async () => {
  const catalog = listAgentSkills();
  assert.deepEqual(catalog.map(skill => skill.id), ['browser-use', 'research', 'review', 'planning']);
  assert.deepEqual(catalog, SKILL_CATALOG.map(({ id, name, description }) => ({ id, name, description })));
  assert.deepEqual(getAgentSkill('research')?.id, 'research');
  assert.equal(getAgentSkill('missing' as never), null);
  assert.ok(catalog.every(skill => !('content' in skill) && !('path' in skill)));
  assert.ok(SKILL_CATALOG.every(skill => !skill.content.includes('Browser Agent')));
  const tool = createSkillTool(['research']);
  const execute = (input: Record<string, unknown>, signal?: AbortSignal) => tool.execute('skill', input, signal, undefined, undefined as never);
  const result = await execute({ skillId: 'research' });
  const block = result.content[0]; assert.ok(block?.type === 'text');
  assert.match(block.text, /来源|证据/); assert.ok(block.text.length < 12000);
  await assert.rejects(execute({ skillId: 'review' }), /未绑定|不可用/);
  await assert.rejects(execute({ skillId: '../../secret' }));
  await assert.rejects(execute({ skillId: 'research', path: '/tmp/secret', toolIds: ['browser'] }));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(execute({ skillId: 'research' }, controller.signal));
  catalog[0]!.name = 'changed';
  assert.notEqual(listAgentSkills()[0]!.name, 'changed');
});
