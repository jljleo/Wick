import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { SettingsSection } from '../../src/electron/contract.ts';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';
let uninstall: (() => void) | undefined; let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); uninstall?.(); useAppStore.getState().resetForTest(); });
async function mount(fake: FakeGoalLeadBridge, initial: SettingsSection) {
  uninstall = fake.installAsWindowGlobal(); await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() { const [section, setSection] = useState(initial); return <SettingsView section={section} onSelectSection={setSection} />; }
  render(<Wrapper />);
}
function provider(fake: FakeGoalLeadBridge) {
  fake.agentState.catalog = [{ id: 'fixture', name: '测试供应商', configured: true, authTypes: ['api_key', 'oauth'], models: [{ id: 'model', name: '测试模型', thinkingLevels: ['medium', 'high'] }] }];
  fake.agentState.settings.agent = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' };
}
test('模型范围验证、锁定与保存', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake); await mount(fake, 'model-usage');
  fireEvent.change(screen.getByLabelText('超时（分钟）'), { target: { value: '0' } });
  expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('超时（分钟）'), { target: { value: '31' } });
  expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('超时（分钟）'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '41' } });
  expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '1' } });
  expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '40' } });
  await userEvent.click(screen.getByRole('button', { name: '保存模型设置' }));
  await waitFor(() => expect(fake.recordCalls('selectModel')[0]?.[0]).toMatchObject({ version: 3, timeoutMinutes: 1, maxTurns: 40 }));
  act(() => { fake.agentState.locked = true; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled());
  expect(screen.getByText(/无法修改模型设置/)).toBeInTheDocument();
});
test('OAuth 链接、提示、回复和断开，以及已删除任务用量', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake);
  fake.usage.byTask.push({ taskId: crypto.randomUUID(), title: '旧任务', available: false, totals: fake.usage.totals });
  await mount(fake, 'model-usage');
  expect(await screen.findByText('已删除')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'OAuth 连接' }));
  await userEvent.click(await screen.findByRole('button', { name: '打开授权页面' }));
  expect(fake.recordCalls('openProviderAuth')[0]).toEqual(['fixture']);
  act(() => { fake.agentState.auth = { state: 'running', message: '连接中', url: null, code: '1234', prompt: { type: 'secret', message: '输入验证码', options: [] } }; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await userEvent.type(await screen.findByLabelText('输入验证码'), 'secret');
  await userEvent.click(screen.getByRole('button', { name: '提交' }));
  await waitFor(() => expect(fake.recordCalls('replyProviderAuth')[0]).toEqual(['secret']));
  await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
  await waitFor(() => expect(fake.recordCalls('disconnectProvider')[0]).toEqual(['fixture']));
});
test('快捷键冲突与伴侣控制', async () => {
  const fake = new FakeGoalLeadBridge(); fake.companionState.hotkeyConflict = true; await mount(fake, 'hotkey-companion');
  expect(screen.getByRole('alert')).toHaveTextContent('快捷键已被占用');
  await userEvent.click(screen.getByLabelText('快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '关闭' }));
  expect(fake.recordCalls('setCompanionHotkey')[0]).toEqual([{ hotkey: 'disabled' }]);
  await userEvent.click(screen.getByLabelText('在桌面显示 WALLA 小方盒'));
  await userEvent.click(screen.getByRole('button', { name: '重置小方盒位置' }));
  expect(fake.recordCalls('setCompanionVisible')[0]).toEqual([{ visible: false }]); expect(fake.recordCalls('resetCompanionPosition')).toHaveLength(1);
});
test('浏览器配对与撤销、扩展目录及打开网页，不显示令牌', async () => {
  const fake = new FakeGoalLeadBridge(); const requestId = crypto.randomUUID(); fake.seedPendingPairing({ requestId, browserId: 'browser', browserName: '浏览器', code: '0123' });
  fake.browserTree.browsers = [{ browserId: 'browser', browserName: '浏览器', connectedAt: 1, tabs: [{ tabId: 7, windowId: 1, title: '现有网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] }];
  await mount(fake, 'browser'); expect(screen.getByText('0123')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '允许配对' }));
  await waitFor(() => expect(fake.recordCalls('respondBrowserPairing')[0]).toEqual([{ requestId, approved: true }]));
  await userEvent.click(screen.getByRole('button', { name: '打开扩展目录' }));
  await userEvent.click(screen.getByRole('button', { name: '切换至此标签' }));
  await waitFor(() => expect(fake.recordCalls('focusBrowserTab')[0]).toEqual([{ browserId: 'browser', tabId: 7 }]));
  expect(screen.getByRole('button', { name: '打开网页' })).toBeDisabled();
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), 'https://example.org');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab')[0]).toEqual([{ browserId: 'browser', url: 'https://example.org' }]));
  await userEvent.click(screen.getByRole('button', { name: '撤销配对' }));
  await waitFor(() => expect(fake.recordCalls('revokeBrowserPairing')[0]).toEqual([{ browserId: 'browser' }]));
  expect(fake.recordCalls('revealBrowserExtension')).toHaveLength(1); expect(document.body.textContent).not.toContain('pairingToken');
});
test('通用设置同步主题与减弱动态效果', async () => {
  const fake = new FakeGoalLeadBridge(); await mount(fake, 'general');
  await userEvent.click(screen.getByRole('button', { name: '温润浅色' }));
  await userEvent.click(screen.getByLabelText('减弱动态效果'));
  expect(fake.recordCalls('setAppPreferences')).toEqual([[{ theme: 'light' }], [{ reduceMotion: true }]]);
});
test('配置锁、用量过滤和认证取消可见', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake); const task = fake.seedTask({ title: '筛选任务' });
  fake.agentState.configurationLocked = true; await mount(fake, 'model-usage');
  expect(screen.getByRole('button', { name: '保存模型设置' })).toBeDisabled();
  act(() => { fake.agentState.configurationLocked = false; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'OAuth 连接' })).toBeEnabled());
  await userEvent.click(screen.getByLabelText('任务'));
  await userEvent.click(await screen.findByRole('option', { name: '筛选任务' }));
  fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: '2026-01-02' } });
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-01-01' } });
  expect(screen.getByRole('button', { name: '筛选' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-01-03' } });
  await userEvent.click(screen.getByRole('button', { name: '筛选' }));
  await waitFor(() => expect(fake.recordCalls('getUsage').at(-1)?.[0]).toMatchObject({ taskId: task.id, from: expect.any(String), to: expect.any(String) }));
  await userEvent.click(screen.getByRole('button', { name: 'OAuth 连接' }));
  await userEvent.click(await screen.findByRole('button', { name: '取消认证' }));
  expect(fake.recordCalls('cancelProviderAuth')).toHaveLength(1);
  await userEvent.click(await screen.findByRole('button', { name: '完成' }));
  expect(fake.recordCalls('dismissProviderAuth')).toHaveLength(1);
});
test('默认供应商优先显示已配置并限制六行', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake);
  for (let i = 0; i < 8; i++) fake.agentState.catalog.push({ id: `p-${i}`, name: `供应商 ${i}`, configured: i === 7, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  const rows = [...document.querySelectorAll('.provider-card strong')].map(item => item.textContent);
  expect(rows).toEqual(['测试供应商', '供应商 7', '供应商 0', '供应商 1', '供应商 2', '供应商 3']);
  expect(screen.getByRole('button', { name: '展开全部 9 个供应商' })).toBeInTheDocument();
});

test('已配置供应商超过六个时仍全部可见', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake);
  for (let i = 0; i < 7; i++) fake.agentState.catalog.push({ id: `configured-${i}`, name: `已配 ${i}`, configured: true, authTypes: [], models: [] });
  fake.agentState.catalog.push({ id: 'other', name: '未配', configured: false, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  expect(document.querySelectorAll('.provider-card strong')).toHaveLength(8);
  expect(screen.queryByText('未配')).not.toBeInTheDocument();
});

test('供应商目录默认折叠并按名称和 id 搜索', async () => {
  const fake = new FakeGoalLeadBridge(); provider(fake);
  for (let i = 0; i < 8; i++) fake.agentState.catalog.push({ id: `provider-${i}`, name: `供应商 ${i}`, configured: false, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  expect(screen.getByRole('button', { name: '展开全部 9 个供应商' })).toBeInTheDocument();
  expect(screen.queryByText('供应商 7')).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('搜索供应商'), 'provider-7');
  expect(screen.getByText('供应商 7')).toBeInTheDocument();
  expect(screen.queryByText('供应商 0')).not.toBeInTheDocument();
});

test('三个后续能力无假开关并展示真实内置技能', async () => {
  const fake = new FakeGoalLeadBridge(); await mount(fake, 'screen');
  for (const label of ['按需看屏', '本地文件与授权', '命令、技能与 MCP']) {
    await userEvent.click(screen.getByRole('button', { name: label })); expect(screen.getByText('Phase 2 即将上线')).toBeInTheDocument();
    expect(screen.queryAllByRole('switch')).toHaveLength(0); expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  }
  for (const skill of fake.workspace.skills) expect(screen.getByText(skill.name, { selector: 'strong' })).toBeInTheDocument();
});
