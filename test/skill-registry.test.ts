import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillRegistry } from '../src/local/skill-registry.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { BUILTIN_SKILL_CATALOG } from '../src/pi/agent-skills.ts';

const BUILTIN_IDS = ['research', 'review'];

function document(fields: Record<string, string>, body = '技能正文。') {
  return `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n\n${body}\n`;
}

async function writeSkill(root: string, slug: string, fields: Record<string, string>, body?: string) {
  const directory = join(root, slug);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'SKILL.md'), document(fields, body));
  return directory;
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-skill-registry-'));
  const data = join(root, 'data');
  const local = join(data, 'skills');
  const externalA = join(root, 'external-a');
  const externalB = join(root, 'external-b');
  await mkdir(local, { recursive: true });
  await mkdir(externalA, { recursive: true });
  await mkdir(externalB, { recursive: true });
  const preferences = new LocalCapabilitiesPreferences(data);
  const registry = new SkillRegistry({ dataDirectory: data, preferences });
  return {
    root, data, local, externalA, externalB, preferences, registry,
    async setExternalDirs(...paths: string[]) {
      await preferences.set({
        externalSkillDirs: paths.map(path => ({ id: randomUUID(), path, addedAt: new Date().toISOString() })),
      });
    },
    close: () => rm(root, { recursive: true, force: true }),
  };
}

test('SkillRegistry 发现内置、本地与按配置顺序的外部技能，并持久化启停状态', async () => {
  const f = await setup();
  try {
    await writeSkill(f.local, 'notes', { name: '笔记整理', description: '把零散笔记整理成结构化纪要。' });
    const external = await writeSkill(f.externalA, 'helper', {
      id: 'helper-x', name: '外部助手', description: '来自外部只读目录的方法包。',
    });
    await f.setExternalDirs(f.externalA);
    const first = await f.registry.refresh();

    assert.deepEqual(first.skills.slice(0, BUILTIN_IDS.length).map(skill => skill.id), BUILTIN_IDS);
    assert.deepEqual(first.skills.map(skill => skill.id), [...BUILTIN_IDS, 'notes', 'helper-x']);
    assert.deepEqual(first.skills.map(skill => skill.source),
      ['builtin', 'builtin', 'local', 'external']);
    assert.equal(first.skills.find(skill => skill.id === 'helper-x')?.name, '外部助手');
    assert.equal(first.localSkillsDir, f.local);
    assert.equal(first.externalDirs.length, 1);
    assert.equal(first.externalDirs[0]?.path, f.externalA);
    assert.deepEqual(first.conflicts, []);
    assert.deepEqual(first.diagnostics, []);
    assert.ok(first.skills.every(skill => skill.enabled));
    assert.ok(BUILTIN_SKILL_CATALOG.every(item => first.skills.some(skill =>
      skill.id === item.id && skill.name === item.name && skill.description === item.description)));
    assert.ok(first.skills.every(skill => !('body' in skill) && !('path' in skill)));

    const disabled = await f.registry.setEnabled('notes', false);
    assert.equal(disabled.skills.find(skill => skill.id === 'notes')?.enabled, false);
    assert.deepEqual(f.registry.enabledSkills().map(skill => skill.id), [...BUILTIN_IDS, 'helper-x']);
    assert.deepEqual((await f.preferences.load()).disabledSkillIds, ['notes']);
    const enabled = await f.registry.setEnabled('notes', true);
    assert.equal(enabled.skills.find(skill => skill.id === 'notes')?.enabled, true);
    assert.deepEqual((await f.preferences.load()).disabledSkillIds, []);
    await assert.rejects(f.registry.setEnabled('missing', false), /找不到.*技能/);
    assert.equal(external.endsWith('helper'), true);
  } finally { await f.close(); }
});

test('升级后不自动启用被旧内置技能遮蔽的同名文件', async () => {
  const f = await setup();
  try {
    for (const id of ['browser-use', 'planning']) {
      await writeSkill(f.local, id, { id, name: id, description: '原先因重名被跳过。' });
    }
    const state = await f.registry.refresh();
    assert.deepEqual(state.skills.map(skill => skill.id), BUILTIN_IDS);
    assert.equal(state.diagnostics.filter(item => item.message.includes('更换 ID')).length, 2);
  } finally { await f.close(); }
});

test('内置 ID 绝对优先，本地优先于外部，外部按配置顺序先到先得并记录冲突', async () => {
  const f = await setup();
  try {
    await writeSkill(f.local, 'research', {
      id: 'research', name: '伪造研究', description: '试图覆盖内置研究技能。',
    });
    await writeSkill(f.local, 'shared', { id: 'shared', name: '本地共享', description: '本地版本。' });
    await writeSkill(f.externalA, 'review', {
      id: 'review', name: '伪造审阅', description: '试图覆盖内置审阅技能。',
    });
    await writeSkill(f.externalA, 'shared', { id: 'shared', name: '外部共享 A', description: '外部版本 A。' });
    await writeSkill(f.externalB, 'shared', { id: 'shared', name: '外部共享 B', description: '外部版本 B。' });
    await writeSkill(f.externalA, 'ext-only', { id: 'ext-only', name: '仅外部 A', description: '外部目录 A 独有。' });
    await writeSkill(f.externalB, 'ext-only', { id: 'ext-only', name: '仅外部 B', description: '外部目录 B 同名。' });
    await f.setExternalDirs(f.externalA, f.externalB);
    const state = await f.registry.refresh();

    assert.equal(state.skills.find(skill => skill.id === 'research')?.name, '资料研究');
    assert.equal(state.skills.find(skill => skill.id === 'review')?.name, '独立审阅');
    assert.equal(state.skills.find(skill => skill.id === 'shared')?.name, '本地共享');
    assert.equal(state.skills.find(skill => skill.id === 'ext-only')?.name, '仅外部 A');
    assert.equal(state.skills.filter(skill => skill.id === 'research').length, 1);
    assert.equal(state.skills.filter(skill => skill.id === 'shared').length, 1);

    const bySkipped = new Map(state.conflicts.map(conflict => [conflict.skippedPath, conflict]));
    assert.equal(bySkipped.size, state.conflicts.length);
    const builtinConflict = bySkipped.get(join(f.local, 'research', 'SKILL.md'));
    assert.equal(builtinConflict?.keptSource, 'builtin');
    assert.equal(builtinConflict?.skillId, 'research');
    assert.equal(bySkipped.get(join(f.externalA, 'review', 'SKILL.md'))?.keptSource, 'builtin');
    assert.equal(bySkipped.get(join(f.externalA, 'shared', 'SKILL.md'))?.keptSource, 'local');
    assert.equal(bySkipped.get(join(f.externalB, 'shared', 'SKILL.md'))?.keptSource, 'local');
    assert.equal(bySkipped.get(join(f.externalB, 'ext-only', 'SKILL.md'))?.keptSource, 'external');
    assert.equal(bySkipped.get(join(f.externalB, 'ext-only', 'SKILL.md'))?.keptPath,
      join(f.externalA, 'ext-only', 'SKILL.md'));
  } finally { await f.close(); }
});

test('损坏 frontmatter 与不可读外部目录只产生诊断，不影响其他技能', async () => {
  const f = await setup();
  try {
    await writeSkill(f.local, 'good', { name: '合法技能', description: '可正常加载。' });
    await writeSkill(f.local, 'no-description', { name: '缺少描述' });
    await writeSkill(f.local, 'empty-name', { name: '""', description: '空名称。' });
    await writeSkill(f.local, 'long-name', { name: `"${'长'.repeat(101)}"`, description: '名称过长。' });
    await writeSkill(f.local, 'long-id', { id: 'a'.repeat(81), name: '过长 ID', description: 'ID 过长。' });
    await writeSkill(f.local, 'bad-id', { id: 'Bad_ID', name: '大写 ID', description: 'ID 非法。' });
    await writeSkill(f.local, 'plain', { name: '普通值', description: '普通值', body: '' });
    await mkdir(join(f.local, 'no-frontmatter'), { recursive: true });
    await writeFile(join(f.local, 'no-frontmatter', 'SKILL.md'), '# 没有 frontmatter\n');
    await mkdir(join(f.local, 'empty-dir'), { recursive: true });
    await symlink(f.externalA, join(f.local, 'linked-dir'));
    await f.setExternalDirs(join(f.root, 'missing-external'));
    const state = await f.registry.refresh();

    assert.ok(state.skills.some(skill => skill.id === 'good'));
    assert.equal(state.skills.some(skill => skill.id === 'no-description'), false);
    assert.equal(state.skills.some(skill => skill.id === 'empty-name'), false);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /no-description/);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /empty-name/);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /long-name/);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /long-id|bad-id/);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /no-frontmatter/);
    assert.match(state.diagnostics.map(item => item.path).join('\n'), /missing-external/);
    assert.equal(state.skills.filter(skill => skill.id === 'linked-dir').length, 0);
    assert.ok(state.skills.every(skill => skill.source !== 'external'));
  } finally { await f.close(); }
});

test('refresh 重新扫描磁盘并反映新增技能', async () => {
  const f = await setup();
  try {
    const initial = await f.registry.refresh();
    assert.equal(initial.skills.some(skill => skill.id === 'later'), false);
    await writeSkill(f.local, 'later', { name: '后来添加', description: '刷新后才出现。' });
    assert.equal(f.registry.enabledSkills().some(skill => skill.id === 'later'), false);
    const refreshed = await f.registry.refresh();
    assert.equal(refreshed.skills.some(skill => skill.id === 'later'), true);
  } finally { await f.close(); }
});

test('只读资料清单与读取受技能根目录、硬禁与二进制边界保护', async () => {
  const f = await setup();
  try {
    const skillDir = await writeSkill(f.local, 'guide', { name: '资料技能', description: '带参考资料。' });
    await mkdir(join(skillDir, 'references'), { recursive: true });
    await writeFile(join(skillDir, 'references', 'guide.md'), '引用资料正文。');
    await writeFile(join(skillDir, 'assets.bin'), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(skillDir, 'notes.txt'), '普通笔记。');
    await writeFile(join(skillDir, '.env'), 'SECRET=1');
    await writeFile(join(f.root, 'secret.txt'), '目录外的秘密。');
    await symlink(join(f.root, 'secret.txt'), join(skillDir, 'escape.md'));
    await f.registry.refresh();

    const resources = await f.registry.listResources('guide');
    assert.deepEqual(resources, ['assets.bin', 'notes.txt', 'references/guide.md']);
    assert.deepEqual(await f.registry.listResources('research'), []);

    assert.equal((await f.registry.readResource('guide', 'references/guide.md')).content, '引用资料正文。');
    await assert.rejects(f.registry.readResource('guide', '../secret.txt'), /相对路径/);
    await assert.rejects(f.registry.readResource('guide', join(f.root, 'secret.txt')), /相对路径/);
    await assert.rejects(f.registry.readResource('guide', 'escape.md'), /目录之外/);
    await assert.rejects(f.registry.readResource('guide', '.env'), /凭据|安全边界/);
    await assert.rejects(f.registry.readResource('guide', 'assets.bin'), /二进制/);
    await assert.rejects(f.registry.readResource('guide', 'missing.md'), /找不到/);
    await assert.rejects(f.registry.readResource('research', 'notes.md'), /内置技能/);
    await assert.rejects(f.registry.readResource('missing', 'a.md'), /找不到.*技能/);
  } finally { await f.close(); }
});

test('读取超过 256 KiB 的资料按上限截断并给出明确标记', async () => {
  const f = await setup();
  try {
    const skillDir = await writeSkill(f.local, 'big', { name: '大资料', description: '带超大资料。' });
    await writeFile(join(skillDir, 'big.txt'), 'a'.repeat(256 * 1024 + 100));
    await f.registry.refresh();
    const read = await f.registry.readResource('big', 'big.txt');
    assert.equal(read.truncated, true);
    assert.ok(read.bytes > 256 * 1024);
    assert.match(read.content, /内容超过 256 KiB，已截断/);
    assert.ok(read.content.length < 256 * 1024 + 200);
  } finally { await f.close(); }
});

test('外部目录添加去重、移除生效，非目录与硬禁路径被拒绝', async () => {
  const f = await setup();
  try {
    const state = await f.registry.addExternalDirs([f.externalA]);
    assert.equal(state.externalDirs.length, 1);
    const duplicate = await f.registry.addExternalDirs([f.externalA]);
    assert.equal(duplicate.externalDirs.length, 1);
    const file = join(f.root, 'not-a-dir.txt');
    await writeFile(file, 'x');
    await assert.rejects(f.registry.addExternalDirs([file]), /不是文件夹/);
    await assert.rejects(f.registry.addExternalDirs([join(f.data, 'skills')]), /无需重复添加/);
    const removed = await f.registry.revokeExternalDir(state.externalDirs[0]!.id);
    assert.equal(removed.externalDirs.length, 0);
    await assert.rejects(f.registry.revokeExternalDir(state.externalDirs[0]!.id), /找不到该外部技能目录/);
  } finally { await f.close(); }
});
