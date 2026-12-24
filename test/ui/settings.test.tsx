import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { SettingsSection } from '../../src/electron/contract.ts';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { App } from '../../src/renderer/App.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';
let uninstall: (() => void) | undefined; let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); uninstall?.(); useAppStore.getState().resetForTest(); });
async function mount(fake: FakeWickBridge, initial: SettingsSection, modelTaskId?: string) {
  uninstall = fake.installAsWindowGlobal(); await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() { const [section, setSection] = useState(initial); return <SettingsView section={section} onSelectSection={setSection} modelTaskId={modelTaskId} />; }
  render(<Wrapper />);
}
function provider(fake: FakeWickBridge) {
  fake.agentState.catalog = [{ id: 'fixture', name: '测试供应商', configured: true, authTypes: ['api_key', 'oauth'], models: [{ id: 'model', name: '测试模型', thinkingLevels: ['medium', 'high'], supportsImage: true }] }];
  fake.agentState.settings.agent = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' };
}
test('模型范围验证、自动保存与锁定', async () => {
  const fake = new FakeWickBridge(); provider(fake); await mount(fake, 'model-usage');
  await userEvent.click(screen.getByText('运行限制（高级）'));
  fireEvent.change(screen.getByLabelText('单轮超时（分钟）'), { target: { value: '0' } });
  expect(screen.getByRole('alert')).toHaveTextContent('超时须为 1–30 分钟');
  fireEvent.change(screen.getByLabelText('单轮超时（分钟）'), { target: { value: '31' } });
  expect(screen.getByRole('alert')).toHaveTextContent('超时须为 1–30 分钟');
  fireEvent.change(screen.getByLabelText('单轮超时（分钟）'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '41' } });
  expect(screen.getByRole('alert')).toHaveTextContent('最大轮次须为 2–40');
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '1' } });
  expect(screen.getByRole('alert')).toHaveTextContent('最大轮次须为 2–40');
  fireEvent.change(screen.getByLabelText('最大轮次'), { target: { value: '40' } });
  fireEvent.blur(screen.getByLabelText('最大轮次'));
  await waitFor(() => expect(fake.recordCalls('selectModel')[0]?.[0]).toMatchObject({ version: 3, timeoutMinutes: 1, maxTurns: 40 }));
  // 未修改值时失焦不重复写盘。
  fireEvent.blur(screen.getByLabelText('最大轮次'));
  expect(fake.recordCalls('selectModel')).toHaveLength(1);
  // 任务执行不再锁住全局模型配置，只有真正的配置/认证互斥才锁定。
  act(() => { fake.agentState.locked = true; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: '选择模型' })).toBeEnabled());
  act(() => {
    fake.agentState.configurationLocked = true;
    fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
  });
  await waitFor(() => expect(screen.getByRole('button', { name: '选择模型' })).toBeDisabled());
  expect(screen.getByLabelText('单轮超时（分钟）')).toBeDisabled();
  expect(screen.getByLabelText('最大轮次')).toBeDisabled();
  expect(screen.getByText(/无法修改模型设置/)).toBeInTheDocument();
});

test('模型配置先呈现当前模型，再进入供应商连接与添加流程', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.catalog.push(
    { id: 'other-1', name: '另一个供应商', configured: false, authTypes: ['api_key'], models: [] },
  );
  await mount(fake, 'model-usage');

  const currentModel = screen.getByRole('heading', { name: '当前默认模型' });
  const providers = screen.getByRole('heading', { name: '供应商连接' });
  expect(currentModel.compareDocumentPosition(providers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('model-current-summary')).toHaveTextContent('测试供应商');
  expect(screen.getByTestId('model-current-summary')).toHaveTextContent('测试模型');
  expect(screen.queryByText('另一个供应商')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
  expect(screen.getByRole('dialog', { name: '模型选择' })).toBeInTheDocument();
  expect(screen.getByText('思考强度')).toBeInTheDocument();
  expect(screen.queryByText('思考力度')).not.toBeInTheDocument();
  await userEvent.keyboard('{Escape}');

  await userEvent.click(screen.getByRole('button', { name: '添加供应商' }));
  expect(screen.getByRole('region', { name: '添加供应商' })).toBeInTheDocument();
  expect(screen.getByText('另一个供应商')).toBeInTheDocument();
});

test('已保存模型从目录消失时明确显示不可用', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.settings.agent.model = 'removed-model';
  await mount(fake, 'model-usage');

  expect(screen.getByTestId('model-selection-status')).toHaveTextContent('模型不可用');
  expect(screen.getByTestId('model-current-summary')).toHaveTextContent('请选择模型');
});
test('从原任务进入模型设置时仅把当前选择应用到该任务', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  const taskId = crypto.randomUUID();
  useAppStore.setState({ activeNavigation: { view: 'settings', settingsSection: 'model-usage', taskId } });
  await mount(fake, 'model-usage', taskId);
  await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '测试模型' }));
  await waitFor(() => expect(fake.recordCalls('selectTaskModel')[0]?.[0]).toMatchObject({
    taskId,
    provider: 'fixture',
    model: 'model',
    thinkingLevel: 'medium',
  }));
  expect(fake.recordCalls('selectModel')).toHaveLength(0);
});

test('S09-5：任务级模型设置回显目标任务模型并提供切回全局默认入口', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.catalog[0]!.models.push({ id: 'other', name: '任务专用模型', thinkingLevels: ['high'], supportsImage: false });
  const sessionId = crypto.randomUUID();
  const task = fake.seedTask({
    title: '任务级模型',
    primarySessionId: sessionId,
    participants: [{
      sessionId,
      name: 'Wick',
      model: { provider: 'fixture', model: 'other', thinkingLevel: 'high' },
      skillIds: [],
      toolIds: [],
      status: 'idle',
      action: '',
      error: null,
    }],
  });
  await mount(fake, 'model-usage', task.id);
  expect(screen.getByRole('button', { name: '选择模型' })).toHaveTextContent('任务专用模型');
  expect(screen.getByText(/仅作用于该任务/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '改用全局默认' }));
  await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toEqual({
    taskId: task.id,
    ...fake.agentState.settings.agent,
  }));
  expect(screen.getByRole('button', { name: '选择模型' })).toHaveTextContent('测试模型');
});

test('任务级选完模型后切回全局设置调思考强度，不会把任务模型写进全局默认', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.catalog[0]!.models.push({ id: 'other', name: '任务专用模型', thinkingLevels: ['low', 'medium', 'high'], supportsImage: false });
  const task = fake.seedTask({ title: '不串写全局任务' });
  uninstall = fake.installAsWindowGlobal();
  render(<App />);
  await screen.findByText('不串写全局任务');
  act(() => {
    fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'model-usage', taskId: task.id });
  });
  await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '任务专用模型' }));
  await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({
    taskId: task.id,
    model: 'other',
  }));

  await userEvent.click(screen.getByTestId('nav-workbench'));
  await userEvent.click(screen.getByTestId('nav-settings'));
  expect(screen.getByRole('button', { name: '选择模型' })).toHaveTextContent('测试模型');
  await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('button', { name: '高' }));
  await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({
    agent: { provider: 'fixture', model: 'model', thinkingLevel: 'high' },
  }));
});

test('App 在首次设置导航消费后仍保留原任务模型来源', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  const task = fake.seedTask({ title: 'App 原任务' });
  uninstall = fake.installAsWindowGlobal();
  render(<App />);
  await screen.findByText('App 原任务');
  act(() => {
    fake.emitCompanionEvent({
      kind: 'navigate', view: 'settings', settingsSection: 'model-usage', taskId: task.id,
    });
  });
  await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '测试模型' }));
  await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({ taskId: task.id }));
});

test('任务级模型设置目标不会泄漏到后续全局设置入口', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  const task = fake.seedTask({ title: '作用域任务' });
  uninstall = fake.installAsWindowGlobal();
  render(<App />);
  await screen.findByText('作用域任务');
  act(() => {
    fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'model-usage', taskId: task.id });
  });
  await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '测试模型' }));
  await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({ taskId: task.id }));

  await userEvent.click(screen.getByTestId('nav-workbench'));
  await userEvent.click(screen.getByTestId('nav-settings'));
  await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '测试模型' }));
  await waitFor(() => expect(fake.recordCalls('selectModel')).toHaveLength(1));
  expect(fake.recordCalls('selectModel').at(-1)?.[0]).not.toHaveProperty('taskId');

  await userEvent.click(screen.getByTestId('nav-workbench'));
  await userEvent.click(screen.getByTestId('nav-settings'));
  await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('option', { name: '测试模型' }));
  await waitFor(() => expect(fake.recordCalls('selectModel')).toHaveLength(2));
  expect(fake.recordCalls('selectModel').at(-1)?.[0]).not.toHaveProperty('taskId');
  expect(fake.recordCalls('selectTaskModel')).toHaveLength(1);
});

test('OAuth 链接、提示、回复和断开，以及已删除任务用量', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.usage.byTask.push({ taskId: crypto.randomUUID(), title: '旧任务', available: false, totals: fake.usage.totals });
  await mount(fake, 'model-usage');
  expect(await screen.findByText('已删除')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '管理连接' }));
  await userEvent.click(screen.getByRole('button', { name: 'OAuth 连接' }));
  await userEvent.click(await screen.findByRole('button', { name: '打开授权页面' }));
  expect(fake.recordCalls('openProviderAuth')[0]).toEqual(['fixture']);
  act(() => { fake.agentState.auth = { state: 'running', message: '连接中', url: null, code: '1234', prompt: { type: 'secret', message: '输入验证码', options: [] } }; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await userEvent.type(await screen.findByLabelText('输入验证码'), 'secret');
  await userEvent.click(screen.getByRole('button', { name: '提交' }));
  await waitFor(() => expect(fake.recordCalls('replyProviderAuth')[0]).toEqual(['secret']));
  expect(screen.getByRole('button', { name: '断开连接' }).className).not.toContain('opacity-0');
  expect(screen.getByRole('button', { name: 'OAuth 连接' }).className).not.toContain('opacity-0');
  await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
  await waitFor(() => expect(fake.recordCalls('disconnectProvider')[0]).toEqual(['fixture']));
});
test('S09-2：认证步骤切换会清空明文回复，文本提示允许空提交', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByRole('button', { name: '管理连接' }));
  await userEvent.click(screen.getByRole('button', { name: 'OAuth 连接' }));
  act(() => {
    fake.agentState.auth = { state: 'running', message: '连接中', url: null, code: null, prompt: { type: 'secret', message: '输入密钥', options: [] } };
    fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
  });
  const secret = await screen.findByLabelText('输入密钥');
  expect(screen.getByRole('button', { name: '提交' })).toBeDisabled();
  await userEvent.type(secret, 'sk-live-secret');
  expect(screen.getByRole('button', { name: '提交' })).not.toBeDisabled();

  // 认证推进到下一步时，上一步的明文必须被丢掉；文本提示允许空串提交。
  act(() => {
    fake.agentState.auth = { state: 'running', message: '连接中', url: null, code: null, prompt: { type: 'text', message: '输入备注', options: [] } };
    fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
  });
  const note = await screen.findByLabelText('输入备注');
  expect(note).toHaveValue('');
  expect(screen.getByRole('button', { name: '提交' })).not.toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: '提交' }));
  await waitFor(() => expect(fake.recordCalls('replyProviderAuth').at(-1)).toEqual(['']));
});

test('S09-8：伴侣或语音快照缺失时禁用对应控件而不是回退默认值', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'hotkey-companion');
  act(() => useAppStore.setState({ companionState: null, voiceState: null }));
  expect(screen.getByRole('combobox', { name: '文字指令快捷键' })).toBeDisabled();
  expect(screen.getByRole('combobox', { name: '语音快捷键' })).toBeDisabled();
  expect(screen.getByLabelText('专注/投屏隐身')).toBeDisabled();
});

test('S09-8：快捷键保存在前一次完成前串行触发', async () => {
  const gates: Array<() => void> = [];
  class SlowBridge extends FakeWickBridge {
    override setCompanionHotkey(input: Parameters<FakeWickBridge['setCompanionHotkey']>[0]) {
      return new Promise<Awaited<ReturnType<FakeWickBridge['setCompanionHotkey']>>>(resolve => {
        gates.push(() => void super.setCompanionHotkey(input).then(resolve));
      });
    }
  }
  const fake = new SlowBridge();
  await mount(fake, 'hotkey-companion');
  await userEvent.click(screen.getByLabelText('文字指令快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '关闭' }));
  await userEvent.click(screen.getByLabelText('文字指令快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '⌘ ⇧ K' }));
  await act(async () => {});
  expect(gates).toHaveLength(1);
  await act(async () => { gates.shift()?.(); });
  await act(async () => {});
  expect(gates).toHaveLength(1);
  await act(async () => { gates.shift()?.(); });
  await act(async () => {});
  expect(fake.recordCalls('setCompanionHotkey')).toEqual([[{ hotkey: 'disabled' }], [{ hotkey: 'CommandOrControl+Shift+K' }]]);
});

test('快捷键冲突与伴侣控制', async () => {
  const fake = new FakeWickBridge(); fake.companionState.hotkeyConflict = true; await mount(fake, 'hotkey-companion');
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('快捷键已被占用');
  expect(alert).toHaveTextContent('Alt+Space');
  expect(alert).toHaveTextContent(/Spotlight.*输入法/);
  await userEvent.click(screen.getByRole('button', { name: '切换为备选快捷键' }));
  expect(fake.recordCalls('setCompanionHotkey').at(-1)).toEqual([{ hotkey: 'CommandOrControl+Shift+Space' }]);
  act(() => { fake.companionState.hotkeyConflict = false; fake.emitCompanionEvent({ kind: 'sync', scope: 'preferences' }); });
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  await userEvent.click(screen.getByLabelText('文字指令快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '关闭' }));
  expect(fake.recordCalls('setCompanionHotkey').at(-1)).toEqual([{ hotkey: 'disabled' }]);
  await userEvent.click(screen.getByLabelText('专注/投屏隐身'));
  await userEvent.click(screen.getByRole('button', { name: '唤出灵动岛' }));
  expect(fake.recordCalls('setCompanionStealth')).toContainEqual([{ stealth: true }]);
  expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
    { action: 'open_drawer', tab: 'chat', focus: true },
  ]);
  expect(screen.queryByText(/小方盒|投喂口/)).not.toBeInTheDocument();
});
test('浏览器配对与撤销、扩展目录及打开网页，不显示令牌', async () => {
  const fake = new FakeWickBridge(); const requestId = crypto.randomUUID(); fake.seedPendingPairing({ requestId, browserId: 'browser', browserName: '浏览器', code: '0123' });
  fake.browserTree.browsers = [{ browserId: 'browser', browserName: '浏览器', connectedAt: 1, tabs: [{ tabId: 7, windowId: 1, title: '现有网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] }];
  await mount(fake, 'browser'); expect(screen.getByText('0123')).toBeInTheDocument();
  const installDetails = screen.getByText('查看安装步骤').closest('details') as HTMLDetailsElement;
  expect(installDetails.open).toBe(false);
  await userEvent.click(screen.getByText('查看安装步骤'));
  expect(installDetails.open).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: '允许配对' }));
  await waitFor(() => expect(fake.recordCalls('respondBrowserPairing')[0]).toEqual([{ requestId, approved: true }]));
  await userEvent.click(screen.getByRole('button', { name: '打开扩展目录' }));
  await userEvent.click(screen.getByRole('button', { name: '切换至此标签' }));
  await waitFor(() => expect(fake.recordCalls('focusBrowserTab')[0]).toEqual([{ browserId: 'browser', tabId: 7 }]));
  expect(screen.getByRole('button', { name: '打开网页' })).toBeDisabled();
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), 'https://example.org');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab')[0]).toEqual([{ browserId: 'browser', url: 'https://example.org' }]));
  expect(screen.getByLabelText('新网页链接 浏览器')).toHaveValue('');
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), 'example.com');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab').at(-1)).toEqual([{ browserId: 'browser', url: 'https://example.com' }]));
  // S09-4：带端口的裸域名与 localhost 也必须补全协议，不能原样透传成非法 URL。
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), 'example.com:8080');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab').at(-1)).toEqual([{ browserId: 'browser', url: 'https://example.com:8080' }]));
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), 'localhost:3000');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab').at(-1)).toEqual([{ browserId: 'browser', url: 'https://localhost:3000' }]));
  // D3：局域网 IP 加端口同样必须补全协议。
  await userEvent.type(screen.getByLabelText('新网页链接 浏览器'), '192.168.1.1:3000');
  await userEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(fake.recordCalls('openBrowserTab').at(-1)).toEqual([{ browserId: 'browser', url: 'https://192.168.1.1:3000' }]));
  expect(screen.getByRole('button', { name: '撤销配对' }).className).not.toContain('opacity-0');
  expect(screen.getByRole('button', { name: '切换至此标签' }).className).not.toContain('opacity-0');
  expect(screen.getByRole('button', { name: '复制路径' }).className).not.toContain('opacity-0');
  await userEvent.click(screen.getByRole('button', { name: '撤销配对' }));
  await waitFor(() => expect(fake.recordCalls('revokeBrowserPairing')[0]).toEqual([{ browserId: 'browser' }]));
  expect(fake.recordCalls('revealBrowserExtension')).toHaveLength(1); expect(document.body.textContent).not.toContain('pairingToken');
});
test('通用设置同步主题与减弱动态效果', async () => {
  const fake = new FakeWickBridge(); await mount(fake, 'general');
  await userEvent.click(screen.getByRole('button', { name: '跟随系统' }));
  await userEvent.click(screen.getByRole('button', { name: '浅色' }));
  await userEvent.click(screen.getByLabelText('减弱动态效果'));
  expect(fake.recordCalls('setAppPreferences')).toEqual([[{ theme: 'system' }], [{ theme: 'light' }], [{ reduceMotion: true }]]);
});
test('切换设置分组时内容区回到顶部，不继承上一组滚动位置', async () => {
  const fake = new FakeWickBridge(); provider(fake); await mount(fake, 'model-usage');
  const content = document.querySelector<HTMLElement>('.settings-content');
  expect(content).not.toBeNull();
  content!.scrollTop = 197;
  await userEvent.click(screen.getByRole('button', { name: '通用' }));
  expect(screen.getByRole('button', { name: '通用' })).toHaveAttribute('aria-current', 'page');
  expect(content!.scrollTop).toBe(0);
  content!.scrollTop = 88;
  await userEvent.click(screen.getByRole('button', { name: '模型与用量' }));
  expect(content!.scrollTop).toBe(0);
});

test('配置锁、用量过滤和认证取消可见', async () => {
  const fake = new FakeWickBridge(); provider(fake); const task = fake.seedTask({ title: '筛选任务' });
  fake.agentState.configurationLocked = true; await mount(fake, 'model-usage');
  expect(screen.getByRole('button', { name: '选择模型' })).toBeDisabled();
  act(() => { fake.agentState.configurationLocked = false; fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: '管理连接' })).toBeEnabled());
  await userEvent.click(screen.getByLabelText('任务'));
  await userEvent.click(await screen.findByRole('option', { name: '筛选任务' }));
  fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: '2026-01-02' } });
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-01-01' } });
  expect(screen.getByRole('button', { name: '筛选' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-01-03' } });
  await userEvent.click(screen.getByRole('button', { name: '筛选' }));
  await waitFor(() => expect(fake.recordCalls('getUsage').at(-1)?.[0]).toMatchObject({ taskId: task.id, from: expect.any(String), to: expect.any(String) }));
  await userEvent.click(screen.getByRole('button', { name: '管理连接' }));
  await userEvent.click(screen.getByRole('button', { name: 'OAuth 连接' }));
  await userEvent.click(await screen.findByRole('button', { name: '取消认证' }));
  expect(fake.recordCalls('cancelProviderAuth')).toHaveLength(1);
  await userEvent.click(await screen.findByRole('button', { name: '完成' }));
  expect(fake.recordCalls('dismissProviderAuth')).toHaveLength(1);
});
test('供应商连接区只显示已连接项，添加流程再显示未连接目录', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  for (let i = 0; i < 8; i++) fake.agentState.catalog.push({ id: `p-${i}`, name: `供应商 ${i}`, configured: i === 7, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  const rows = [...document.querySelectorAll('.provider-card strong')].map(item => item.textContent);
  expect(rows).toEqual(['测试供应商', '供应商 7']);
  await userEvent.click(screen.getByRole('button', { name: '添加供应商' }));
  expect(screen.getByRole('button', { name: '显示全部 7 个供应商' })).toBeInTheDocument();
  expect(screen.getByText('供应商 0')).toBeInTheDocument();
});

test('已配置供应商超过六个时仍全部可见', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  for (let i = 0; i < 7; i++) fake.agentState.catalog.push({ id: `configured-${i}`, name: `已配 ${i}`, configured: true, authTypes: [], models: [] });
  fake.agentState.catalog.push({ id: 'other', name: '未配', configured: false, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  expect(document.querySelectorAll('.provider-card strong')).toHaveLength(8);
  expect(screen.queryByText('未配')).not.toBeInTheDocument();
});

test('供应商目录默认折叠并按名称和 id 搜索', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  for (let i = 0; i < 8; i++) fake.agentState.catalog.push({ id: `provider-${i}`, name: `供应商 ${i}`, configured: false, authTypes: [], models: [] });
  await mount(fake, 'model-usage');
  expect(screen.getByRole('button', { name: '添加供应商' })).toBeInTheDocument();
  expect(screen.queryByText('供应商 7')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '添加供应商' }));
  await userEvent.type(screen.getByLabelText('搜索供应商'), 'provider-7');
  expect(screen.getByText('供应商 7')).toBeInTheDocument();
  expect(screen.queryByText('供应商 0')).not.toBeInTheDocument();
});

test('本地文件设置页替换占位，命令技能与 MCP 展示真实控件', async () => {
  const fake = new FakeWickBridge(); await mount(fake, 'local-files');
  expect(screen.getByRole('heading', { name: '本地文件与授权' })).toBeInTheDocument();
  expect(screen.queryByText('即将推出')).not.toBeInTheDocument();
  for (const group of ['受管产物目录', '长期文件夹授权', '安全边界']) {
    expect(screen.getByRole('heading', { name: group })).toBeInTheDocument();
  }

  await userEvent.click(screen.getByRole('button', { name: '命令、技能与 MCP' }));
  expect(screen.getByRole('heading', { name: '命令、技能与 MCP' })).toBeInTheDocument();
  expect(screen.queryByText('即将推出')).not.toBeInTheDocument();
  for (const group of ['命令权限', '技能', 'MCP Server']) {
    expect(screen.getByRole('heading', { name: group })).toBeInTheDocument();
  }
  // 命令总开关 + 内置 2 项技能启停开关。
  expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  expect(screen.getByRole('checkbox', { name: '受控命令总开关' })).toBeChecked();
  expect(screen.getByText('Seatbelt 已启用')).toBeInTheDocument();
  const safetyDetails = screen.getByText('查看命令安全边界').closest('details') as HTMLDetailsElement;
  expect(safetyDetails.open).toBe(false);
  await userEvent.click(screen.getByText('查看命令安全边界'));
  expect(safetyDetails.open).toBe(true);
  expect(screen.getByText('安全读取')).toBeInTheDocument();
  for (const name of ['刷新技能', '打开技能目录', '添加外部目录']) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  }
  // Ticket 06 起 MCP 区块拥有真实控件；默认无配置时不渲染任何服务启停开关。
  expect(screen.getByText(/尚未配置 MCP Server/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '导入配置' })).toBeInTheDocument();
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
});

test('设置导航九项全部为真实页面且不再渲染「即将推出」占位', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'model-usage');
  const labels = [
    '模型与用量', '通用', '灵动岛与快捷键', '日常浏览器',
    '看屏与桌面操控', '语音交互', '本地文件与授权', '开发工具', '命令、技能与 MCP',
  ];
  expect(document.querySelectorAll('.settings-nav button')).toHaveLength(9);
  for (const label of labels) {
    await userEvent.click(screen.getByRole('button', { name: label }));
    expect(screen.getByRole('heading', { level: 1, name: label })).toBeInTheDocument();
    expect(screen.queryByText('即将推出')).not.toBeInTheDocument();
  }
});

test('每个设置页都有首屏说明，长页提供本页能力导航', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'model-usage');
  const labels = [
    '模型与用量', '通用', '灵动岛与快捷键', '日常浏览器',
    '看屏与桌面操控', '语音交互', '本地文件与授权', '开发工具', '命令、技能与 MCP',
  ];
  for (const label of labels) {
    await userEvent.click(screen.getByRole('button', { name: label }));
    expect(screen.getByTestId('settings-page-description')).toBeInTheDocument();
  }
  expect(screen.getByRole('navigation', { name: '命令、技能与 MCP 页面导航' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '命令权限' })).toHaveAttribute('href', '#settings-commands');
  expect(screen.getByRole('link', { name: '技能' })).toHaveAttribute('href', '#settings-skills');
  expect(screen.getByRole('link', { name: 'MCP Server' })).toHaveAttribute('href', '#settings-mcp');
});

test('后台目录刷新时不锁定模型设置表单', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.configurationLocked = true;
  fake.agentState.backgroundRefresh = true;
  await mount(fake, 'model-usage');
  expect(await screen.findByText('正在后台更新模型目录…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '选择模型' })).toBeEnabled();
});

test('数字输入清零不触发 NaN，自动保存后跨标签保留且支持测试连接与目录打开', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByText('运行限制（高级）'));
  const timeoutInput = screen.getByLabelText('单轮超时（分钟）');
  fireEvent.change(timeoutInput, { target: { value: '' } });
  expect(timeoutInput).toHaveValue('');
  expect(screen.getByRole('alert')).toHaveTextContent('超时须为 1–30 分钟');
  fireEvent.change(timeoutInput, { target: { value: '12' } });
  expect(screen.getByText('有未保存更改')).toBeInTheDocument();
  fireEvent.blur(timeoutInput);
  await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({ timeoutMinutes: 12 }));
  expect(screen.queryByText('有未保存更改')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(await screen.findByText(/连接正常/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '通用' }));
  await userEvent.click(screen.getByRole('button', { name: '打开数据目录' }));
  await userEvent.click(screen.getByRole('button', { name: '打开日志目录' }));
  expect(fake.recordCalls('revealAppDirectory')).toEqual([[{ kind: 'data' }], [{ kind: 'logs' }]]);

  await userEvent.click(screen.getByRole('button', { name: '模型与用量' }));
  await userEvent.click(screen.getByText('运行限制（高级）'));
  expect(screen.getByLabelText('单轮超时（分钟）')).toHaveValue('12');
  expect(screen.queryByText('有未保存更改')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '近 7 天' }));
  await waitFor(() => expect(fake.recordCalls('getUsage').at(-1)?.[0]).toMatchObject({ timeZone: expect.any(String), from: expect.any(String), to: expect.any(String) }));
});

test('浏览器配对被拒绝或无待配对时显示冷却后回扩展重新申请指引', async () => {
  const fake = new FakeWickBridge();
  const requestId = crypto.randomUUID();
  fake.seedPendingPairing({ requestId, browserId: 'chrome', browserName: 'Chrome', code: '4821' });
  await mount(fake, 'browser');

  expect(screen.getByText(/冷却.*扩展.*重新/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '拒绝' }));
  await waitFor(() => expect(fake.recordCalls('respondBrowserPairing')[0]).toEqual([{ requestId, approved: false }]));
  expect(screen.getByText('暂无配对请求')).toBeInTheDocument();
  expect(screen.getByText(/冷却.*扩展.*重新/)).toBeInTheDocument();
});

test('桥接未运行时可从浏览器设置重新启动并刷新状态', async () => {
  const fake = new FakeWickBridge();
  fake.browserBridgeInfo.running = false;
  await mount(fake, 'browser');
  const restart = await screen.findByRole('button', { name: '重新启动桥接' });
  await userEvent.click(restart);
  await waitFor(() => expect(fake.recordCalls('restartBrowserBridge')).toHaveLength(1));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('桥接运行中不显示重新启动按钮', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'browser');
  await screen.findByRole('heading', { name: '扩展安装' });
  expect(screen.queryByRole('button', { name: '重新启动桥接' })).not.toBeInTheDocument();
});

test('修改有效运行限制后立刻点击断开连接不会吞掉点击，连续编辑两个字段也不丢保存', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  let resolveFirst!: () => void;
  const origSelect = fake.selectModel.bind(fake);
  let calls = 0;
  fake.selectModel = (settings => {
    calls += 1;
    if (calls === 1) {
      return new Promise<typeof fake.agentState>(resolve => {
        resolveFirst = () => { void origSelect(settings).then(resolve); };
      });
    }
    return origSelect(settings);
  }) as typeof fake.selectModel;

  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByText('运行限制（高级）'));
  const timeout = screen.getByLabelText('单轮超时（分钟）');
  const turns = screen.getByLabelText('最大轮次');
  await userEvent.clear(timeout);
  await userEvent.type(timeout, '12');
  // 点击第二个输入框会触发第一个输入框 onBlur（save #1 进入 in-flight）。
  await userEvent.clear(turns);
  await userEvent.type(turns, '28');
  fireEvent.blur(turns);
  resolveFirst();
  await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({ timeoutMinutes: 12, maxTurns: 28 }));

  await userEvent.clear(turns);
  await userEvent.type(turns, '30');
  await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
  await waitFor(() => expect(fake.recordCalls('disconnectProvider')[0]).toEqual(['fixture']));
});

test('非法运行限制跨设置分组切换后仍保持展开，并可放弃未保存修改', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByText('运行限制（高级）'));
  fireEvent.change(screen.getByLabelText('单轮超时（分钟）'), { target: { value: '0' } });
  await userEvent.click(screen.getByRole('button', { name: '通用' }));
  await userEvent.click(screen.getByRole('button', { name: '模型与用量' }));
  expect(screen.getByLabelText('单轮超时（分钟）')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '恢复已保存值' }));
  expect(screen.getByLabelText('单轮超时（分钟）')).toHaveValue(String(fake.agentState.settings.timeoutMinutes));
});

test('搜索未连接供应商不影响已连接列表，收起添加流程会清空搜索词；无供应商时前往配置可直接展开添加区', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  fake.agentState.catalog.push(
    { id: 'deepseek', name: 'DeepSeek', configured: false, authTypes: ['api_key'], models: [] },
  );
  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByRole('button', { name: '添加供应商' }));
  await userEvent.type(screen.getByLabelText('搜索供应商'), 'deepseek');
  // 已连接供应商不应被搜索过滤隐藏。
  expect(screen.getByText('测试供应商')).toBeInTheDocument();
  expect(screen.getByText('DeepSeek')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '收起添加流程' }));
  expect(screen.getByText('测试供应商')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '添加供应商' }));
  expect(screen.getByLabelText('搜索供应商')).toHaveValue('');

  // 未连接任何供应商时，在模型浮层点「前往配置供应商」直接展开本页添加区而非空转。
  act(() => {
    fake.agentState.catalog[0]!.configured = false;
    fake.agentState.settings.agent = { provider: '', model: '', thinkingLevel: 'medium' };
    fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
  });
  await userEvent.click(screen.getByRole('button', { name: '收起添加流程' }));
  await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
  await userEvent.click(screen.getByRole('button', { name: '前往配置供应商' }));
  expect(screen.getByRole('region', { name: '添加供应商' })).toBeInTheDocument();
  expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
});

test('S09-5：断开供应商后即使草稿已改动也回到已保存快照', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  await mount(fake, 'model-usage');
  await userEvent.click(screen.getByText('运行限制（高级）'));
  const savedMaxTurns = String(fake.agentState.settings.maxTurns);
  const turns = screen.getByLabelText('最大轮次') as HTMLInputElement;
  await userEvent.clear(turns);
  await userEvent.type(turns, '1');
  expect(turns).toHaveValue('1');
  await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
  await waitFor(() => expect(fake.recordCalls('disconnectProvider')[0]).toEqual(['fixture']));
  // 目录里的默认模型可能随断开一起消失，草稿必须退回已保存值而不是继续悬空。
  await waitFor(() => expect(screen.getByLabelText('最大轮次')).toHaveValue(savedMaxTurns));
});

test('D1：Home 运行中占用供应商时禁用断开连接', async () => {
  const fake = new FakeWickBridge(); provider(fake);
  const sessionId = crypto.randomUUID();
  fake.seedHome({
    status: 'running',
    primarySessionId: sessionId,
    participants: [{
      sessionId,
      name: 'Wick',
      model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
      skillIds: [],
      toolIds: [],
      status: 'running',
      action: '',
      error: null,
    }],
  });
  await mount(fake, 'model-usage');
  expect(await screen.findByRole('button', { name: '断开连接' })).toBeDisabled();
});

test('D1：后台 Task 处于 waiting 占用供应商时禁用断开连接', async () => {
  const fakeWaiting = new FakeWickBridge(); provider(fakeWaiting);
  const sessionId = crypto.randomUUID();
  fakeWaiting.seedTask({
    title: '等待审批',
    status: 'waiting',
    primarySessionId: sessionId,
    participants: [{
      sessionId,
      name: 'Wick',
      model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
      skillIds: [],
      toolIds: [],
      status: 'running',
      action: '',
      error: null,
    }],
  });
  await mount(fakeWaiting, 'model-usage');
  expect(await screen.findByRole('button', { name: '断开连接' })).toBeDisabled();
});

test('语音设置权限状态展示辅助功能（含 Custom 修饰键与顶部刷新联动）', async () => {
  const fake = new FakeWickBridge();
  fake.desktopPermissions = { accessibility: 'denied', screenRecording: 'granted' };
  fake.voiceState.settings = {
    ...fake.voiceState.settings,
    voiceHotkey: 'Custom',
    recordedVoiceHotkey: { accelerator: 'Control', label: '左 Control', keyCode: 59, modifier: 'control' },
  };
  await mount(fake, 'voice');

  expect(await screen.findByText('辅助功能')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: '开启辅助功能' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '开启辅助功能' }));
  expect(fake.recordCalls('openAccessibilitySettings')).toHaveLength(1);

  const callsBeforeRefresh = fake.recordCalls('getDesktopPermissions').length;
  fake.desktopPermissions = { accessibility: 'granted', screenRecording: 'granted' };
  await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  await waitFor(() => expect(fake.recordCalls('getDesktopPermissions').length).toBeGreaterThan(callsBeforeRefresh));
  await waitFor(() => expect(screen.queryByRole('button', { name: '开启辅助功能' })).not.toBeInTheDocument());
});
