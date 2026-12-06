import { useEffect, useState } from 'react';
import type { ScreenPermissionStatus, ScreenSettings } from '../../screen/screen-contract.ts';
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

export function ScreenSettingsSection() {
  const [settings, setSettings] = useState<ScreenSettings | null>(null);
  const [permission, setPermission] = useState<ScreenPermissionStatus>('unknown');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    setLoading(true);
    setError('');
    const api = getDesktopApi();
    const [settingsResult, permissionResult] = await Promise.allSettled([
      api.getScreenSettings(),
      api.getScreenPermission(),
    ]);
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
    setLoading(false);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const setEphemeral = async (ephemeral: boolean) => {
    if (!settings || saving) return;
    setSaving(true);
    setError('');
    try {
      setSettings(await getDesktopApi().setScreenSettings({ ...settings, ephemeral }));
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setSaving(false);
    }
  };

  const openPermissionSettings = async () => {
    setError('');
    try {
      await getDesktopApi().openScreenPermissionSettings();
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  return (
    <section className="settings-section space-y-8">
      <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">按需看屏</h1>
      {error && <Alert as="p">{error}</Alert>}

      <SettingSection title="隐私与留存">
        <SettingRow
          as="label"
          label="仅当轮内存发送、不落盘保存"
          description="开启后不保存截图文件；关闭时截图随任务受管保存，并在删除任务时一并清理。"
        >
          <Switch
            ariaLabel="仅当轮内存发送、不落盘保存"
            checked={settings?.ephemeral ?? false}
            disabled={loading || saving || !settings}
            onCheckedChange={ephemeral => void setEphemeral(ephemeral)}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title="系统屏幕录制权限"
        aside={
          <span role="status" className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-2 rounded-full',
                permission === 'granted' ? 'bg-[var(--status-green)]' : 'bg-[var(--status-amber)]',
              )}
            />
            {permissionLabels[permission]}
          </span>
        }
        className="space-y-3.5"
      >
        <p className="m-0 max-w-[620px] text-[12px] text-[var(--text-secondary)]">
          仅在你主动点击「看屏幕」或选择窗口时请求截图。在 macOS 系统设置中允许后需重启 WALLA 生效；开发模式（npm start）下请允许启动它的终端应用或 Electron。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={loading} onClick={() => void refresh()}>
            刷新状态
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void openPermissionSettings()}>
            打开系统设置
          </Button>
        </div>
      </SettingSection>
    </section>
  );
}
