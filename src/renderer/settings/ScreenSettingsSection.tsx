import { useEffect, useRef, useState } from 'react';
import type { ScreenPermissionStatus, ScreenSettings, ScreenSettingsPatch } from '../../screen/screen-contract.ts';
import type { DesktopPermissions } from '../../desktop/desktop-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';

const permissionLabels: Record<ScreenPermissionStatus, string> = {
  granted: '已授权',
  denied: '未授权',
  restricted: '受系统限制',
  'not-determined': '待首次授权',
  unknown: '未知',
};

function PermissionStatus({ label, status }: { label: string; status: ScreenPermissionStatus }) {
  return (
    <span role="status" aria-label={`${label}：${permissionLabels[status]}`} className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
      <span
        aria-hidden="true"
        className={cn('h-2 w-2 rounded-full', status === 'granted' ? 'bg-[var(--status-green)]' : 'bg-[var(--status-amber)]')}
      />
      {label}：{permissionLabels[status]}
    </span>
  );
}

export function ScreenSettingsSection() {
  const [settings, setSettings] = useState<ScreenSettings | null>(null);
  const [permission, setPermission] = useState<ScreenPermissionStatus>('unknown');
  const [desktopPermissions, setDesktopPermissions] = useState<DesktopPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // 刷新与保存的探测会晚到：只认最后一次请求 + 仅挂载期间写状态，避免陈旧结果覆盖最新保存。
  const refreshSeq = useRef(0);
  const mounted = useRef(true);

  const refresh = async () => {
    const seq = ++refreshSeq.current;
    setLoading(true);
    setError('');
    const api = getDesktopApi();
    const [settingsResult, permissionResult, desktopResult] = await Promise.allSettled([
      api.getScreenSettings(),
      api.getScreenPermission(),
      api.getDesktopPermissions(),
    ]);
    if (seq !== refreshSeq.current || !mounted.current) return;
    if (settingsResult.status === 'fulfilled') {
      setSettings(settingsResult.value);
    } else {
      setError(formatUiError(settingsResult.reason).message);
    }
    if (permissionResult.status === 'fulfilled') {
      setPermission(permissionResult.value);
    } else {
      setPermission('unknown');
      setError(current => current || formatUiError(permissionResult.reason).message);
    }
    setDesktopPermissions(desktopResult.status === 'fulfilled' ? desktopResult.value : null);
    setLoading(false);
  };

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, []);

  const save = async (patch: ScreenSettingsPatch) => {
    if (!settings || saving) return;
    setSaving(true);
    setError('');
    refreshSeq.current += 1;
    try {
      const next = await getDesktopApi().setScreenSettings(patch);
      if (mounted.current) setSettings(next);
    } catch (caught) {
      if (mounted.current) setError(formatUiError(caught).message);
    } finally {
      if (mounted.current) {
        setSaving(false);
        setLoading(false);
      }
    }
  };

  const open = async (action: () => Promise<void>) => {
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  return (
    <section className="settings-section">
      <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">看屏与桌面操控</h1>
      {error && <Alert as="p">{error}</Alert>}

      <SettingSection title="自动看屏">
        <SettingRow
          as="label"
          label="发送时自动附带当前窗口画面"
          description="只在你从灵动岛发消息或语音停麦时抓取一帧前台窗口，用完即弃；工作台内发送、贴了图片或关闭本开关时都不抓屏。"
        >
          <Switch
            ariaLabel="发送时自动附带当前窗口画面"
            checked={settings?.autoContextEnabled ?? false}
            disabled={loading || saving || !settings}
            onCheckedChange={autoContextEnabled => void save({ autoContextEnabled })}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="手动看屏">
        <SettingRow
          as="label"
          label="仅当轮内存发送、不落盘保存"
          description="开启后不保存截图文件；关闭时截图随任务受管保存，并在删除任务时一并清理。"
        >
          <Switch
            ariaLabel="仅当轮内存发送、不落盘保存"
            checked={settings?.ephemeral ?? false}
            disabled={loading || saving || !settings}
            onCheckedChange={ephemeral => void save({ ephemeral })}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="桌面操控">
        <SettingRow
          as="label"
          label="允许后台任务在你看得见的前提下操控桌面"
          description="仅后台任务可用，按可访问性动作优先、像素点击兜底；操控期间灵动岛常驻急停条，你随时可点急停或按 ⌥Esc，重新接管鼠标键盘也会立即停止。"
        >
          <Switch
            ariaLabel="允许后台任务在你看得见的前提下操控桌面"
            checked={settings?.desktopControlEnabled ?? false}
            disabled={loading || saving || !settings}
            onCheckedChange={desktopControlEnabled => void save({ desktopControlEnabled })}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title="系统权限"
        aside={
          <span role="status" className="inline-flex flex-wrap items-center gap-3">
            <PermissionStatus label="屏幕录制" status={permission} />
            <PermissionStatus label="辅助功能" status={desktopPermissions?.accessibility ?? 'unknown'} />
          </span>
        }
        className="space-y-4"
      >
        <p className="m-0 max-w-[620px] text-[12px] leading-relaxed text-[var(--text-secondary)]">
          看屏需要「屏幕录制」，桌面操控还需要「辅助功能」。在 macOS 系统设置中授权后需重启 WALLA 生效；macOS 15 起系统可能每月再次确认录屏权限，确认后同样需要重启。
        </p>
        <div className="flex flex-wrap gap-2 pt-0.5">
          <Button type="button" variant="secondary" size="sm" disabled={loading || saving} onClick={() => void refresh()}>
            刷新状态
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void open(() => getDesktopApi().openScreenPermissionSettings())}>
            打开屏幕录制设置
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void open(() => getDesktopApi().openAccessibilitySettings())}>
            打开辅助功能设置
          </Button>
        </div>
      </SettingSection>
    </section>
  );
}
