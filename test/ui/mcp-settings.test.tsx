import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { CommandsSkillsMcpSection } from '../../src/renderer/settings/CommandsSkillsMcpSection.tsx';
import type { McpServerView } from '../../src/mcp/mcp-contract.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
afterEach(() => { uninstall?.(); });
async function mount(fake: FakeWickBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { render(<CommandsSkillsMcpSection />); });
}

function server(over: Partial<McpServerView> = {}): McpServerView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Fixture MCP',
    slug: 'fixture',
    transport: { transport: 'stdio', command: 'node', args: ['server.mjs'], cwd: null },
    envKeys: [{ key: 'FIXTURE_TOKEN', hasValue: true }],
    headerKeys: [],
    enabled: true,
    status: 'trusted',
    connected: false,
    error: null,
    fingerprint: 'f'.repeat(64),
    trustedAt: new Date().toISOString(),
    tools: [
      { name: 'read_echo', description: 'read', readOnly: true, destructive: false, enabled: true },
      { name: 'write_echo', description: 'write', readOnly: false, destructive: true, enabled: true },
    ],
    ...over,
  };
}

test('MCP 区块展示连接状态、工具数量与单工具权限标注', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = {
    servers: [
      server(),
      server({
        id: '22222222-2222-4222-8222-222222222222', name: 'Pending MCP', slug: 'pending', enabled: false,
        status: 'unverified', fingerprint: null, tools: [], transport: { transport: 'http', url: 'https://mcp.example.com/mcp' },
        headerKeys: [{ key: 'Authorization', hasValue: true }], envKeys: [],
      }),
      server({
        id: '33333333-3333-4333-8333-333333333333', name: 'Drifted MCP', slug: 'drifted',
        status: 'retrust_required', fingerprint: null, tools: [], enabled: true,
      }),
    ],
    activeTools: 2, maxActiveTools: 40, limitReached: false, configError: null,
  };
  await mount(fake);
  expect(await screen.findByText('Fixture MCP')).toBeInTheDocument();
  expect(screen.getByText('已启用')).toBeInTheDocument();
  expect(screen.getByText('已配置 3 个服务 · 2 个工具已启用')).toBeInTheDocument();
  expect(screen.getByText('待测试')).toBeInTheDocument();
  expect(screen.getByText('待重新信任')).toBeInTheDocument();
  expect(screen.getByText(/已启用 2 \/ 40 个工具/)).toBeInTheDocument();
  expect(screen.getByText('read_echo')).toBeInTheDocument();
  expect(screen.getAllByText('读取无需确认').length).toBeGreaterThan(0);
  expect(screen.getAllByText('执行前确认').length).toBeGreaterThan(0);
  expect(screen.getByText(/远程服务 · https:\/\/mcp\.example\.com\/mcp/)).toBeInTheDocument();
  expect(screen.getAllByText(/未连接（按需懒加载）/).length).toBeGreaterThan(0);
  // 密钥只以键名出现，值永不回显。
  expect(screen.getAllByText(/环境变量 1 项/).length).toBeGreaterThan(0);
  expect(screen.queryByText('fixture-token')).not.toBeInTheDocument();
  expect(fake.recordCalls('mcpList')).toHaveLength(1);
});

test('同时标记只读与破坏性的工具按执行前确认展示，不误标直接读取', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = {
    servers: [server({
      tools: [
        { name: 'both_hints', description: '只读声明但可能破坏状态', readOnly: true, destructive: true, enabled: true },
      ],
    })],
    activeTools: 1, maxActiveTools: 40, limitReached: false, configError: null,
  };
  await mount(fake);
  expect(await screen.findByText('both_hints')).toBeInTheDocument();
  expect(screen.getAllByText('执行前确认').length).toBeGreaterThan(0);
  expect(screen.getByText('破坏性')).toBeInTheDocument();
  expect(screen.queryByText('读取无需确认')).not.toBeInTheDocument();
});

test('测试连接展示真实工具预览，信任并启用使用预览指纹', async () => {
  const fake = new FakeWickBridge();
  const pending = server({
    id: '22222222-2222-4222-8222-222222222222', name: 'Pending MCP', slug: 'pending', enabled: false,
    status: 'unverified', fingerprint: null, tools: [],
  });
  fake.mcpState = { servers: [pending], activeTools: 0, maxActiveTools: 40, limitReached: false, configError: null };
  fake.mcpPreview = {
    fingerprint: 'c'.repeat(64),
    latencyMs: 23,
    tools: [
      { name: 'greet', description: '只读问候', readOnly: true, destructive: false, enabled: true },
      { name: 'write_row', description: '写入', readOnly: false, destructive: true, enabled: true },
    ],
  };
  await mount(fake);
  await userEvent.click(await screen.findByRole('button', { name: '测试连接' }));
  await waitFor(() => expect(fake.recordCalls('mcpTest')[0]?.[0]).toEqual({ serverId: pending.id }));
  expect(await screen.findByText(/发现 2 个工具/)).toBeInTheDocument();
  expect(screen.getByText(/指纹 cccccccccccc/)).toBeInTheDocument();
  expect(screen.getByText('greet')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '信任并启用' }));
  await waitFor(() => expect(fake.recordCalls('mcpTrustEnable')[0]?.[0]).toEqual({
    serverId: pending.id, expectedFingerprint: 'c'.repeat(64),
  }));
  expect(await screen.findByText('已启用')).toBeInTheDocument();
});

test('编辑时可显式清空已保存的密钥，未勾选且留空则保持原密钥', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = {
    servers: [
      server(),
      server({
        id: '22222222-2222-4222-8222-222222222222', name: 'HTTP MCP', slug: 'http', fingerprint: null,
        transport: { transport: 'http', url: 'https://mcp.example.com/mcp' },
        headerKeys: [{ key: 'Authorization', hasValue: true }], envKeys: [], tools: [], enabled: false,
      }),
    ],
    activeTools: 0, maxActiveTools: 40, limitReached: false, configError: null,
  };
  await mount(fake);
  await screen.findByText('Fixture MCP');

  await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!);
  const clear = screen.getByRole('checkbox', { name: '清空已保存的密钥' });
  expect(clear).not.toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('mcpUpsert')[0]?.[0]).not.toHaveProperty('env'));

  await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!);
  await userEvent.click(screen.getByRole('checkbox', { name: '清空已保存的密钥' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('mcpUpsert')[1]?.[0]).toMatchObject({
    serverId: '11111111-1111-4111-8111-111111111111',
    env: {},
  }));
  expect(fake.recordCalls('mcpUpsert')[1]?.[0]).not.toHaveProperty('headers');

  // Clearing then typing a replacement must submit the new secret, not the empty clear marker.
  await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!);
  await userEvent.click(screen.getByRole('checkbox', { name: '清空已保存的密钥' }));
  fireEvent.change(screen.getByLabelText('环境变量'), { target: { value: 'API_TOKEN=replacement' } });
  expect(screen.getByRole('checkbox', { name: '清空已保存的密钥' })).not.toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('mcpUpsert')[2]?.[0]).toMatchObject({
    env: { API_TOKEN: 'replacement' },
  }));

  await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[1]!);
  await userEvent.click(screen.getByRole('checkbox', { name: '清空已保存的密钥' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('mcpUpsert')[3]?.[0]).toMatchObject({
    serverId: '22222222-2222-4222-8222-222222222222',
    headers: {},
  }));
  expect(fake.recordCalls('mcpUpsert')[3]?.[0]).not.toHaveProperty('env');
  expect(screen.queryByText('fixture-token')).not.toBeInTheDocument();
});

test('单服务与单工具开关分别调用 mcp:set-enabled 与 mcp:set-tool-enabled', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = { servers: [server()], activeTools: 2, maxActiveTools: 40, limitReached: false, configError: null };
  await mount(fake);
  fireEvent.click(await screen.findByRole('checkbox', { name: '启用 Fixture MCP' }));
  await waitFor(() => expect(fake.recordCalls('mcpSetEnabled')[0]?.[0]).toEqual({ serverId: '11111111-1111-4111-8111-111111111111', enabled: false }));
  fireEvent.click(screen.getByRole('checkbox', { name: '启用工具 write_echo' }));
  await waitFor(() => expect(fake.recordCalls('mcpSetToolEnabled')[0]?.[0]).toMatchObject({ toolName: 'write_echo', enabled: false }));
});

test('新增表单、mcpServers JSON 导入与删除都经过宿主 IPC', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  expect(await screen.findByText(/尚未配置 MCP Server/)).toBeInTheDocument();

  expect(screen.queryByLabelText('MCP Server 名称')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '添加 MCP' }));

  fireEvent.change(screen.getByLabelText('MCP Server 名称'), { target: { value: 'Stdio Draft' } });
  fireEvent.change(screen.getByLabelText('启动命令'), { target: { value: 'node' } });
  fireEvent.change(screen.getByLabelText('命令参数'), { target: { value: 'server.mjs --flag' } });
  fireEvent.change(screen.getByLabelText('环境变量'), { target: { value: 'API_TOKEN=secret-value' } });
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('mcpUpsert')[0]?.[0]).toMatchObject({
    name: 'Stdio Draft',
    transport: { transport: 'stdio', command: 'node', args: ['server.mjs', '--flag'] },
    env: { API_TOKEN: 'secret-value' },
  }));
  expect(await screen.findByText('Stdio Draft')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '导入配置' }));
  fireEvent.change(screen.getByLabelText('mcpServers JSON'), {
    target: { value: JSON.stringify({ mcpServers: { Remote: { url: 'https://mcp.example.com/mcp' } } }) },
  });
  await userEvent.click(screen.getByRole('button', { name: '导入配置' }));
  await waitFor(() => expect(fake.recordCalls('mcpImportJson')[0]?.[0]).toMatchObject({ json: expect.stringContaining('mcpServers') }));
  expect(await screen.findByText('Remote')).toBeInTheDocument();

  await userEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!);
  await waitFor(() => expect(fake.recordCalls('mcpDelete')[0]?.[0]).toMatchObject({ serverId: expect.any(String) }));
  expect(screen.queryByText('Stdio Draft')).not.toBeInTheDocument();
});

test('刷新按钮常驻可见且编辑与导入面板互斥', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = { servers: [server()], activeTools: 2, maxActiveTools: 40, limitReached: false, configError: null };
  await mount(fake);
  expect(await screen.findByText('Fixture MCP')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(fake.recordCalls('mcpList')).toHaveLength(2));

  await userEvent.click(screen.getByRole('button', { name: '导入配置' }));
  expect(screen.getByLabelText('mcpServers JSON')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '编辑' }));
  expect(screen.queryByLabelText('mcpServers JSON')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '收起编辑' })).toBeInTheDocument();
});

test('配置损坏与上限提示以可读告警呈现', async () => {
  const fake = new FakeWickBridge();
  fake.mcpState = { servers: [], activeTools: 0, maxActiveTools: 40, limitReached: true, configError: 'MCP Server 配置文件结构无效，原文件已保留。' };
  await mount(fake);
  expect(await screen.findByText(/原文件已保留/)).toBeInTheDocument();
  expect(screen.getByText(/活跃 MCP 工具已达上限 40/)).toBeInTheDocument();
});

test('IPC 错误以可读告警呈现', async () => {
  const broken = new FakeWickBridge();
  broken.setNextCallError('mcpList', { code: 'WICK_500', message: 'MCP Server 管理尚未就绪。' });
  await mount(broken);
  expect(await screen.findByText('MCP Server 管理尚未就绪。')).toBeInTheDocument();
});
