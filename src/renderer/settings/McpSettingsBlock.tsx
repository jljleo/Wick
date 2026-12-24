import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import type { BadgeVariant } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input, Textarea } from '../components/ui/input.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import type {
  McpServerStatus, McpServerView, McpSnapshot, McpTestResult, McpUpsertInput,
} from '../../mcp/mcp-contract.ts';

const STATUS_LABELS: Record<McpServerStatus, string> = {
  unverified: '待测试',
  trusted: '已启用',
  retrust_required: '待重新信任',
  disabled: '已停用',
  error: '错误',
};

const STATUS_VARIANTS: Record<McpServerStatus, BadgeVariant> = {
  unverified: 'idle',
  trusted: 'done',
  retrust_required: 'wait',
  disabled: 'idle',
  error: 'error',
};

type FormState = {
  serverId?: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string;
  cwd: string;
  url: string;
  env: string;
  headers: string;
  /** Edit-mode only: explicitly drop stored secrets even though the field is never echoed. */
  clearSecrets: boolean;
};

const emptyForm = (): FormState => ({
  name: '', transport: 'stdio', command: '', args: '', cwd: '', url: '', env: '', headers: '',
  clearSecrets: false,
});

function parseSecrets(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    values[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return values;
}

function formFor(server: McpServerView): FormState {
  return {
    serverId: server.id,
    name: server.name,
    transport: server.transport.transport,
    command: server.transport.transport === 'stdio' ? server.transport.command : '',
    args: server.transport.transport === 'stdio' ? server.transport.args.join(' ') : '',
    cwd: server.transport.transport === 'stdio' ? server.transport.cwd ?? '' : '',
    url: server.transport.transport === 'http' ? server.transport.url : '',
    // Secrets are never echoed back; an empty field keeps the stored block.
    env: '',
    headers: '',
    clearSecrets: false,
  };
}

function transportSummary(server: McpServerView): string {
  if (server.transport.transport === 'stdio') {
    return `本机服务 · ${server.transport.command} ${server.transport.args.join(' ')}`.trim();
  }
  return `远程服务 · ${server.transport.url}`;
}

/**
 * MCP Server management: import/test/trust/enable plus per-server and per-tool switches.
 * All credential values stay host-side; this surface only ever sees key names.
 */
export function McpSettingsBlock(): JSX.Element {
  const [snapshot, setSnapshot] = useState<McpSnapshot | null>(null);
  const [previews, setPreviews] = useState<Record<string, McpTestResult>>({});
  const [form, setForm] = useState<FormState>(emptyForm);
  const [importText, setImportText] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const mounted = useRef(true);
  const seq = useRef(0);

  const run = async (key: string, operation: () => Promise<McpSnapshot | void>) => {
    if (busy) return;
    setBusy(key);
    setError('');
    try {
      const next = await operation();
      if (next && mounted.current) setSnapshot(next);
    } catch (cause) {
      if (mounted.current) setError(formatUiError(cause).message);
    } finally {
      if (mounted.current) setBusy('');
    }
  };

  const refresh = async () => {
    const current = ++seq.current;
    setLoading(true);
    try {
      const next = await getDesktopApi().mcpList();
      if (current === seq.current && mounted.current) {
        setSnapshot(next);
        setError('');
      }
    } catch (cause) {
      if (current === seq.current && mounted.current) setError(formatUiError(cause).message);
    } finally {
      if (current === seq.current && mounted.current) setLoading(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, []);

  const submit = () => {
    const name = form.name.trim();
    if (!name) {
      setError('请填写 MCP Server 名称。');
      return;
    }
    const input: McpUpsertInput = form.transport === 'stdio'
      ? {
        ...(form.serverId ? { serverId: form.serverId } : {}),
        name,
        transport: {
          transport: 'stdio',
          command: form.command.trim(),
          args: form.args.split(/\s+/).filter(Boolean),
          ...(form.cwd.trim() ? { cwd: form.cwd.trim() } : {}),
        },
        // Editing without touching the secret field keeps the stored block untouched; the explicit
        // clear switch is the only way to remove stored secrets without echoing them.
        ...(form.clearSecrets
          ? { env: {} }
          : form.serverId && !form.env.trim() ? {} : { env: parseSecrets(form.env) }),
      }
      : {
        ...(form.serverId ? { serverId: form.serverId } : {}),
        name,
        transport: { transport: 'http', url: form.url.trim() },
        ...(form.clearSecrets
          ? { headers: {} }
          : form.serverId && !form.headers.trim() ? {} : { headers: parseSecrets(form.headers) }),
      };
    void run('save', async () => {
      const next = await getDesktopApi().mcpUpsert(input);
      setForm(emptyForm());
      setShowForm(false);
      return next;
    });
  };

  const importJson = () => {
    if (!importText.trim()) {
      setError('请粘贴包含 mcpServers 的 JSON 片段。');
      return;
    }
    void run('import', async () => {
      const next = await getDesktopApi().mcpImportJson({ json: importText });
      setImportText('');
      setShowImport(false);
      return next;
    });
  };

  const testServer = async (server: McpServerView) => {
    if (busy) return;
    setBusy(`test:${server.id}`);
    setError('');
    try {
      const result = await getDesktopApi().mcpTest({ serverId: server.id });
      if (mounted.current) setPreviews(current => ({ ...current, [server.id]: result }));
    } catch (cause) {
      if (mounted.current) setError(formatUiError(cause).message);
    } finally {
      if (mounted.current) setBusy('');
    }
  };

  const trustServer = (server: McpServerView, preview: McpTestResult) => {
    void run(`trust:${server.id}`, async () => {
      const next = await getDesktopApi().mcpTrustEnable({
        serverId: server.id, expectedFingerprint: preview.fingerprint,
      });
      setPreviews(current => {
        const copy = { ...current };
        delete copy[server.id];
        return copy;
      });
      return next;
    });
  };

  const removeServer = (server: McpServerView) => {
    if (!window.confirm(`删除 MCP Server「${server.name}」？已保存的凭据会一并移除。`)) return;
    void run(`delete:${server.id}`, () => getDesktopApi().mcpDelete({ serverId: server.id }));
  };

  return (
    <SettingSection
      title="MCP Server"
      aside={(
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-[var(--text-muted)] tabular-nums" role="status">
            已启用 {snapshot?.activeTools ?? 0} / {snapshot?.maxActiveTools ?? 40} 个工具
          </span>
          <Button size="xs" variant="ghost" onClick={() => void refresh()} disabled={loading || busy !== ''}>
            刷新
          </Button>
          <Button size="xs" variant="secondary" onClick={() => { setForm(emptyForm()); setShowForm(value => !value); setShowImport(false); }}>
            {showForm ? (form.serverId ? '收起编辑' : '收起添加') : '添加 MCP'}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => { setShowImport(value => !value); setShowForm(false); }}>
            {showImport ? '收起导入' : '导入配置'}
          </Button>
        </div>
      )}
    >
      <div className="rounded-xl bg-[var(--accent-soft)] px-3 py-2.5">
        <p className="m-0 text-[14px] font-medium text-[var(--text-primary)]">
          {snapshot?.servers.length ? `已配置 ${snapshot.servers.length} 个服务 · ${snapshot.activeTools ?? 0} 个工具已启用` : '连接外部工具'}
        </p>
        <p className="m-0 mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
          只读工具可以直接使用，写入和有风险的操作仍会在执行前询问你。
        </p>
      </div>
      {snapshot?.configError ? <Alert variant="danger">{snapshot.configError}</Alert> : null}
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {snapshot?.limitReached ? (
        <Alert variant="warning">活跃 MCP 工具已达上限 40 个，请先关闭多余的服务或工具再启用新的。</Alert>
      ) : null}
      {loading && !snapshot ? (
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">正在读取 MCP 配置…</p>
      ) : null}
      {snapshot && snapshot.servers.length === 0 ? (
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
          尚未配置 MCP Server。使用右上角的添加或导入操作开始连接。
        </p>
      ) : null}

      {snapshot?.servers.map(server => {
        const preview = previews[server.id];
        return (
          <div key={server.id} className="space-y-2">
            <SettingRow
              label={(
                <span className="inline-flex items-center gap-2">
                  {server.name}
                  <Badge variant={STATUS_VARIANTS[server.status]}>{STATUS_LABELS[server.status]}</Badge>
                  {server.connected ? <Badge variant="accent">已连接</Badge> : null}
                </span>
              )}
              description={(
                <span className="block min-w-0 space-y-0.5">
                  <span className="block truncate" title={transportSummary(server)}>{transportSummary(server)}</span>
                  <span className="block">
                    {server.connected ? '已连接' : '未连接（按需懒加载）'}
                    {' · '}
                    {server.transport.transport === 'stdio'
                      ? `环境变量 ${server.envKeys.length} 项 · 密钥仅保存在主进程`
                      : `HTTP Headers ${server.headerKeys.length} 项 · 密钥仅保存在主进程`}
                    {' · '}
                    {server.fingerprint ? '已缓存工具指纹' : '尚未信任'}
                  </span>
                </span>
              )}
            >
              <span className="flex shrink-0 items-center gap-2">
                <Switch
                  checked={server.enabled}
                  ariaLabel={`启用 ${server.name}`}
                  onCheckedChange={enabled => {
                    void run(`enabled:${server.id}`, () => getDesktopApi().mcpSetEnabled({ serverId: server.id, enabled }));
                  }}
                />
                <Button size="xs" variant="subtle" onClick={() => void testServer(server)} disabled={busy !== ''}>
                  测试连接
                </Button>
                <Button size="xs" variant="subtle" onClick={() => { setForm(formFor(server)); setShowForm(true); setShowImport(false); }} disabled={busy !== ''}>
                  编辑
                </Button>
                <Button size="xs" variant="ghost" onClick={() => removeServer(server)} disabled={busy !== ''}>
                  删除
                </Button>
              </span>
            </SettingRow>

            {server.error ? <Alert variant="warning">{server.error}</Alert> : null}

            {server.tools.length > 0 ? (
              <div className="space-y-1 pl-2">
                {server.tools.map(tool => (
                  <SettingRow
                    key={tool.name}
                    className="py-1"
                    label={(
                      <span className="inline-flex items-center gap-2">
                        <span className="font-mono text-[12px]">{tool.name}</span>
                        <Badge variant={tool.readOnly && !tool.destructive ? 'done' : 'wait'}>
                          {tool.readOnly && !tool.destructive ? '读取无需确认' : '执行前确认'}
                        </Badge>
                        {tool.destructive ? <Badge variant="error">破坏性</Badge> : null}
                      </span>
                    )}
                  >
                    <Switch
                      checked={tool.enabled}
                      ariaLabel={`启用工具 ${tool.name}`}
                      onCheckedChange={enabled => {
                        void run(`tool:${server.id}:${tool.name}`, () => getDesktopApi().mcpSetToolEnabled({
                          serverId: server.id, toolName: tool.name, enabled,
                        }));
                      }}
                    />
                  </SettingRow>
                ))}
              </div>
            ) : null}

            {preview ? (
              <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
                <p className="m-0 text-[12px] text-[var(--text-secondary)]">
                  发现 {preview.tools.length} 个工具 · 指纹 {preview.fingerprint.slice(0, 12)}… · 连接耗时 {preview.latencyMs} ms
                </p>
                <div className="space-y-1">
                  {preview.tools.map(tool => (
                    <div key={tool.name} className="flex items-center justify-between gap-3 text-[12px]">
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className="font-mono">{tool.name}</span>
                        <Badge variant={tool.readOnly && !tool.destructive ? 'done' : 'wait'}>
                          {tool.readOnly && !tool.destructive ? '读取无需确认' : '执行前确认'}
                        </Badge>
                      </span>
                      <span className="min-w-0 truncate text-[var(--text-muted)]">{tool.description}</span>
                    </div>
                  ))}
                </div>
                <Button size="sm" variant="primary" onClick={() => trustServer(server, preview)} disabled={busy !== ''}>
                  信任并启用
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}

      {showForm && <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] px-3 py-3">
        <h3 className="m-0 text-[14px] font-medium text-[var(--text-primary)]">
          {form.serverId ? '编辑 MCP Server' : '添加 MCP Server'}
        </h3>
        <Input
          aria-label="MCP Server 名称"
          placeholder="例如：本地文件 MCP"
          value={form.name}
          onChange={event => setForm(current => ({ ...current, name: event.target.value }))}
        />
        <div className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <label className="inline-flex items-center gap-1">
            <input
              type="radio"
              name="mcp-transport"
              checked={form.transport === 'stdio'}
              onChange={() => setForm(current => ({ ...current, transport: 'stdio' }))}
            />
            本机服务
          </label>
          <label className="inline-flex items-center gap-1">
            <input
              type="radio"
              name="mcp-transport"
              checked={form.transport === 'http'}
              onChange={() => setForm(current => ({ ...current, transport: 'http' }))}
            />
            远程服务
          </label>
        </div>
        {form.transport === 'stdio' ? (
          <>
            <Input
              aria-label="启动命令"
              placeholder="命令，例如 node"
              value={form.command}
              onChange={event => setForm(current => ({ ...current, command: event.target.value }))}
            />
            <Input
              aria-label="命令参数"
              placeholder="参数，以空格分隔"
              value={form.args}
              onChange={event => setForm(current => ({ ...current, args: event.target.value }))}
            />
            <Input
              aria-label="工作目录"
              placeholder="工作目录（可选）"
              value={form.cwd}
              onChange={event => setForm(current => ({ ...current, cwd: event.target.value }))}
            />
            <Textarea
              aria-label="环境变量"
              rows={2}
              placeholder="KEY=VALUE，每行一个；编辑时留空保持已保存的密钥，输入新值将替换，勾选下方可清空"
              value={form.env}
              onChange={event => setForm(current => ({ ...current, env: event.target.value, clearSecrets: false }))}
            />
          </>
        ) : (
          <>
            <Input
              aria-label="MCP 地址"
              placeholder="https://… 或 http://127.0.0.1:3001/mcp"
              value={form.url}
              onChange={event => setForm(current => ({ ...current, url: event.target.value }))}
            />
            <Textarea
              aria-label="HTTP Headers"
              rows={2}
              placeholder="Authorization=Bearer …，每行一个；编辑时留空保持已保存的密钥，输入新值将替换，勾选下方可清空"
              value={form.headers}
              onChange={event => setForm(current => ({ ...current, headers: event.target.value, clearSecrets: false }))}
            />
          </>
        )}
        {form.serverId ? (
          <label className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              aria-label="清空已保存的密钥"
              checked={form.clearSecrets}
              onChange={event => setForm(current => event.target.checked
                ? { ...current, clearSecrets: true, env: '', headers: '' }
                : { ...current, clearSecrets: false })}
            />
            清空已保存的密钥
          </label>
        ) : null}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="primary" onClick={submit} disabled={busy !== ''}>
            保存
          </Button>
          {form.serverId ? (
            <Button size="sm" variant="ghost" onClick={() => { setForm(emptyForm()); setShowForm(false); }}>取消编辑</Button>
          ) : null}
        </div>
      </div>}

      {showImport && <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] px-3 py-3">
        <h3 className="m-0 text-[14px] font-medium text-[var(--text-primary)]">导入 mcpServers JSON</h3>
        <Textarea
          aria-label="mcpServers JSON"
          rows={4}
          placeholder={'{\n  "mcpServers": {\n    "local": { "command": "node", "args": ["server.mjs"] }\n  }\n}'}
          value={importText}
          onChange={event => setImportText(event.target.value)}
        />
        <Button size="sm" variant="subtle" onClick={importJson} disabled={busy !== ''}>导入配置</Button>
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
          导入后状态为「待测试」，需要先测试连接再信任并启用；启用前不会启动任何子进程或网络连接。
        </p>
      </div>}
    </SettingSection>
  );
}
