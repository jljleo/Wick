import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { LocalCapabilitiesStateView } from '../../local/command-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';

const TIERS = [
  { id: 1, label: '只读免批', detail: 'ls、stat、file、wc、head、tail、cat、rg、find、du、shasum、md5 与只读 git 子命令；只能读取当前任务产物、授权文件夹与附带资料。' },
  { id: 2, label: '逐次审批', detail: '解释器、shell 管道、写入或联网命令会先展示完整命令、工作目录、可写目录与网络状态，批准后才在受限边界内执行。' },
  { id: 3, label: '硬禁止', detail: '提权与系统安全工具、直接 rm/rmdir 删除以及触及凭据路径（SSH、云凭据、钥匙串、.env）的命令直接拒绝，不会弹出审批。' },
] as const;

/**
 * Controlled command master switch + honest OS sandbox state. Persisting happens on the toggle
 * itself; Tier 2 approvals stay inside Tasks and never render here.
 */
export function CommandSettingsBlock(): JSX.Element {
  const [state, setState] = useState<LocalCapabilitiesStateView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const load = async () => {
      try {
        const next = await getDesktopApi().getLocalCapabilitiesState();
        if (mounted.current) setState(next);
      } catch (caught) {
        if (mounted.current) setError(formatUiError(caught).message);
      } finally {
        if (mounted.current) setLoading(false);
      }
    };
    void load();
    return () => { mounted.current = false; };
  }, []);

  const toggle = async (enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await getDesktopApi().setCommandsEnabled({ enabled });
      if (mounted.current) setState(next);
    } catch (caught) {
      if (mounted.current) setError(formatUiError(caught).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const sandbox = state?.commandSandbox;
  return (
    <SettingSection
      title="受控命令"
      aside={sandbox ? (
        <Badge variant={sandbox.available ? 'done' : 'wait'}>
          {sandbox.available ? 'Seatbelt 已启用' : '沙箱降级'}
        </Badge>
      ) : null}
    >
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {loading && !state ? (
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">正在读取受控命令设置…</p>
      ) : null}
      <SettingRow
        label="允许后台任务执行受控命令"
        description="总开关关闭后，任何命令立即返回 403，既不启动子进程也不弹出审批；专属对话永远不能执行命令。"
      >
        <Switch
          checked={state?.commandsEnabled ?? true}
          ariaLabel="受控命令总开关"
          disabled={loading || busy || !state}
          onCheckedChange={enabled => { void toggle(enabled); }}
        />
      </SettingRow>
      {sandbox ? (
        <p className="settings-note m-0 text-[12px] text-[var(--text-secondary)]">
          {sandbox.available
            ? 'macOS Seatbelt 内核沙箱已启用：只允许写任务产物、已授权文件夹与临时目录，凭据读取被硬阻断，默认断网。'
            : `当前没有可用的 OS 沙箱（${sandbox.reason ?? '非 macOS 环境'}）：逐次审批卡会明确标注无内核隔离，绝不会静默降级。`}
        </p>
      ) : null}
      <ul className="m-0 list-disc space-y-2 pl-5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
        {TIERS.map(tier => (
          <li key={tier.id}>
            <span className="font-medium text-[var(--text-primary)]">Tier {tier.id} · {tier.label}</span>
            {'：'}
            {tier.detail}
          </li>
        ))}
      </ul>
    </SettingSection>
  );
}
