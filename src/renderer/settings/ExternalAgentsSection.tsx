import { useEffect, useRef, useState } from 'react';
import type { ExternalState, ExternalUpdate } from '../../codex/codex-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection, SettingsPageHeader } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';

const names = { wick: 'Wick 内置', codex: 'Codex' };

export function ExternalAgentsSection() {
  const [state, setState] = useState<ExternalState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const generation = useRef(0);
  async function refresh(input?: ExternalUpdate) {
    const id = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const api = getDesktopApi();
      const result = await (input ? api.externalAgentsUpdateSettings(input) : api.externalAgentsGetState());
      if (generation.current === id) setState(result);
    } catch (caught) {
      if (generation.current === id) setError(formatUiError(caught).message);
    } finally {
      if (generation.current === id) setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => { generation.current++; };
  }, []);

  const env = state?.environment;
  const status = !state?.codex.enabled ? '未连接' : !env ? '探测失败'
    : [env.version ? `CLI ${env.version} · ${env.loggedIn ? '已登录' : '未登录'}` : 'CLI 不可用',
      env.desktopInstalled ? '桌面端已安装' : '未检测到桌面端'].join(' · ');
  const codexDescription = state?.codex.enabled
    ? status
    : '未连接。开启后，只有你明确同意的开发任务才会按当前顺序交给 Codex。';
  const order = state?.codex.enabled ? state.developerToolOrder : ['wick'] as const;
  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="开发工具"
        description="连接本机 Codex 作为开发任务的协作工具。Wick 会先使用内置能力，只有在你同意后才会把任务交给外部工具。"
        aside={<Badge variant={state?.codex.enabled ? 'done' : 'idle'}>{state?.codex.enabled ? 'Codex 已连接' : '仅使用 Wick'}</Badge>}
      />
      {error && <Alert as="p">{error}</Alert>}
      <SettingSection title="本机连接" aside={
        <Button size="sm" disabled={busy} onClick={() => void refresh()}>{busy ? '更新中…' : '刷新状态'}</Button>
      }>
        {state && <SettingRow label="Codex" description={codexDescription}>
          <Switch id="codex-connection" ariaLabel="连接 Codex" disabled={busy} checked={state.codex.enabled} onCheckedChange={enabled => {
            if (enabled && !state.codex.consentAcceptedAt) setConfirming(true);
            else void refresh({ codex: { ...state.codex, enabled } });
          }} />
        </SettingRow>}
      </SettingSection>
      {state && <SettingSection title="新开发任务的使用顺序">
        <p className="m-0 text-[12px] leading-relaxed text-[var(--text-secondary)]">
          Wick 会先尝试首选工具。只有启用 Codex 后，它才会出现在这个顺序里。
        </p>
        {order.map((tool, index) => (
          <SettingRow key={tool} label={names[tool]} description={index ? '首选不可用时使用' : '首选'}>
            {index > 0 && <Button size="sm" disabled={busy} aria-label={`将 ${names[tool]}设为首选`}
              onClick={() => void refresh({ developerToolOrder: [...order].reverse() })}>设为首选</Button>}
          </SettingRow>
        ))}
      </SettingSection>}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          document.getElementById('codex-connection')?.focus();
        }}>
          <AlertDialogTitle>连接本机 Codex？</AlertDialogTitle>
          <AlertDialogDescription className="mt-2">
            交办时，Wick 可将当轮原话、必要的现场信息和看屏图像发给 Codex。Codex 会按自身机制保存这些内容。你可以随时关闭连接。
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button>取消</Button></AlertDialogCancel>
            <AlertDialogAction asChild><Button variant="primary" onClick={() => void refresh({
              codex: { enabled: true, consentAcceptedAt: new Date().toISOString() },
              developerToolOrder: state?.developerToolOrder.includes('codex') ? state.developerToolOrder : ['wick', 'codex'],
            })}>同意并连接</Button></AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
