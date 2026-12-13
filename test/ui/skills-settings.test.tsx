import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => { unsubscribe?.(); uninstall?.(); useAppStore.getState().resetForTest(); });

async function mount(fake: FakeGoalLeadBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<SettingsView section="commands-skills-mcp" onSelectSection={() => {}} />);
}

test('技能设置展示内置/本机/外部技能、冲突诊断并即时切换启停', async () => {
  const fake = new FakeGoalLeadBridge();
  const externalDirId = crypto.randomUUID();
  fake.skillsState.skills = [
    { id: 'browser-use', name: '浏览器操作', description: '依据真实网页结果执行和核对操作。', source: 'builtin', enabled: true },
    { id: 'research', name: '资料研究', description: '围绕问题核对来源、事实和不确定性。', source: 'builtin', enabled: true },
    { id: 'review', name: '独立审阅', description: '核对需求、实现与证据中的具体问题。', source: 'builtin', enabled: true },
    { id: 'planning', name: '任务规划', description: '澄清目标并制定可验证的最小方案。', source: 'builtin', enabled: true },
    { id: 'notes', name: '笔记整理', description: '把零散笔记整理成结构化纪要。', source: 'local', enabled: true },
    { id: 'helper-x', name: '外部助手', description: '来自外部只读目录的方法包。', source: 'external', enabled: false },
  ];
  fake.skillsState.externalDirs = [{ id: externalDirId, path: '/tmp/external-skills', addedAt: new Date().toISOString() }];
  fake.skillsState.conflicts = [{
    skillId: 'browser-use', keptSource: 'builtin', keptPath: 'builtin:browser-use',
    skippedPath: '/tmp/external-skills/browser-use/SKILL.md',
  }];
  fake.skillsState.diagnostics = [{
    path: '/tmp/external-skills/bad/SKILL.md', message: 'SKILL.md 缺少 YAML frontmatter。',
  }];
  await mount(fake);

  expect(screen.getByRole('heading', { name: '命令、技能与 MCP' })).toBeInTheDocument();
  expect(await screen.findByText('笔记整理')).toBeInTheDocument();
  expect(screen.getByText('外部助手')).toBeInTheDocument();
  for (const name of ['浏览器操作', '资料研究', '独立审阅', '任务规划']) {
    expect(screen.getByText(name)).toBeInTheDocument();
  }
  expect(screen.getByText(/技能冲突/)).toBeInTheDocument();
  expect(screen.getByText(/已跳过 .*browser-use/)).toBeInTheDocument();
  expect(screen.getByText(/SKILL.md 缺少 YAML frontmatter/)).toBeInTheDocument();
  expect(screen.getByText('/tmp/external-skills')).toBeInTheDocument();
  expect(screen.getByText(/data\/skills/)).toBeInTheDocument();

  const notes = screen.getByRole('checkbox', { name: '启用 笔记整理' });
  expect(notes).toBeChecked();
  await userEvent.click(notes);
  await waitFor(() => expect(fake.recordCalls('toggleSkill')[0]?.[0]).toEqual({ skillId: 'notes', enabled: false }));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: '启用 笔记整理' })).not.toBeChecked());

  const helper = screen.getByRole('checkbox', { name: '启用 外部助手' });
  expect(helper).not.toBeChecked();
  await userEvent.click(helper);
  await waitFor(() => expect(fake.recordCalls('toggleSkill')[1]?.[0]).toEqual({ skillId: 'helper-x', enabled: true }));

  await userEvent.click(screen.getByRole('button', { name: '刷新技能' }));
  await waitFor(() => expect(fake.recordCalls('refreshSkills')).toHaveLength(1));
  await userEvent.click(screen.getByRole('button', { name: '打开技能目录' }));
  await waitFor(() => expect(fake.recordCalls('revealAppDirectory')[0]?.[0]).toEqual({ kind: 'skills' }));
  await userEvent.click(screen.getByRole('button', { name: '添加外部目录' }));
  await waitFor(() => expect(fake.recordCalls('addSkillDir')).toHaveLength(1));
  await userEvent.click(screen.getAllByRole('button', { name: '移除目录' })[0]!);
  await waitFor(() => expect(fake.recordCalls('revokeSkillDir')[0]?.[0]).toEqual({ dirId: externalDirId }));
  await waitFor(() => expect(screen.queryByText('/tmp/external-skills')).not.toBeInTheDocument());
});

test('技能切换失败时展示可操作错误且不改动开关', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.skillsState.skills.push(
    { id: 'notes', name: '笔记整理', description: '本地技能。', source: 'local', enabled: true },
  );
  fake.setNextCallError('toggleSkill', { code: 'GOALLEAD_404', message: '找不到该技能，可能已被移除。' });
  await mount(fake);

  const notes = await screen.findByRole('checkbox', { name: '启用 笔记整理' });
  await userEvent.click(notes);
  expect(await screen.findByText('找不到该技能，可能已被移除。')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: '启用 笔记整理' })).toBeChecked();
});
