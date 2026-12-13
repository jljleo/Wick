import { useCallback, useEffect, useState, type JSX } from 'react';
import type { SkillsState } from '../../local/skill-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';

const SOURCE_LABELS = {
  builtin: '内置只读',
  local: '本机技能',
  external: '外部只读',
} as const;

const SOURCE_BADGE = {
  builtin: 'idle',
  local: 'accent',
  external: 'run',
} as const;

/**
 * Dynamic Skill management: built-in baseline, the app-managed `data/skills` entry, external
 * read-only directories, conflict diagnostics and per-skill toggles. Every mutation is persisted
 * by the main process and returns the fresh scan; Skills never grant tools or approvals.
 */
export function SkillsSettingsBlock(): JSX.Element {
  const [state, setState] = useState<SkillsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const api = getDesktopApi();
    setState(await api.getSkills());
  }, []);

  useEffect(() => {
    let active = true;
    void load().catch(caught => {
      if (active) setError(formatUiError(caught).message);
    });
    return () => { active = false; };
  }, [load]);

  const run = async (action: () => Promise<SkillsState>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setState(await action());
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const revealLocal = async () => {
    try {
      await getDesktopApi().revealAppDirectory({ kind: 'skills' });
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  return (
    <SettingSection
      title="技能"
      aside={(
        <div className="settings-actions flex flex-wrap items-center gap-2">
          <Button type="button" variant="subtle" size="sm" disabled={busy} onClick={() => void run(() => getDesktopApi().refreshSkills())}>
            刷新技能
          </Button>
          <Button type="button" variant="subtle" size="sm" onClick={() => void revealLocal()}>
            打开技能目录
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => getDesktopApi().addSkillDir({}))}>
            添加外部目录
          </Button>
        </div>
      )}
    >
      {error && <Alert as="p" className="settings-error">{error}</Alert>}

      <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
        技能只提供只读方法与资料，不授予工具、目录写权限或审批豁免；附带脚本只能经受控命令逐次审批运行。
        本机技能放在 <code className="text-[12px]">{state?.localSkillsDir ?? 'data/skills'}/&lt;slug&gt;/SKILL.md</code>。
      </p>

      {!state ? (
        <p className="m-0 text-[14px] text-[var(--text-secondary)]">正在加载技能…</p>
      ) : (
        <>
          <div className="space-y-0.5">
            {state.skills.map(skill => (
              <SettingRow
                key={skill.id}
                as="label"
                label={(
                  <span className="flex flex-wrap items-center gap-2">
                    {skill.name}
                    <Badge variant={SOURCE_BADGE[skill.source]}>{SOURCE_LABELS[skill.source]}</Badge>
                    <span className="font-mono text-[12px] font-normal text-[var(--text-muted)]">{skill.id}</span>
                  </span>
                )}
                description={skill.description}
              >
                <Switch
                  checked={skill.enabled}
                  disabled={busy}
                  ariaLabel={`启用 ${skill.name}`}
                  onCheckedChange={enabled => void run(() =>
                    getDesktopApi().toggleSkill({ skillId: skill.id, enabled }))}
                />
              </SettingRow>
            ))}
            {!state.skills.length && (
              <p className="m-0 text-[14px] text-[var(--text-secondary)]">暂无可用技能。</p>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-secondary)]">外部只读目录</h3>
            {state.externalDirs.length ? state.externalDirs.map(directory => (
              <SettingRow
                key={directory.id}
                label={<span className="font-mono text-[12px] font-normal break-all text-[var(--text-secondary)]">{directory.path}</span>}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(() => getDesktopApi().revokeSkillDir({ dirId: directory.id }))}
                >
                  移除目录
                </Button>
              </SettingRow>
            )) : (
              <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">尚未添加外部只读技能目录。</p>
            )}
          </div>

          {state.conflicts.length > 0 && (
            <Alert variant="warning" role="status">
              <strong className="block text-[12px] font-semibold">技能冲突</strong>
              <ul className="mt-1 space-y-0.5">
                {state.conflicts.map(conflict => (
                  <li key={`${conflict.skillId}:${conflict.skippedPath}`}>
                    {conflict.skillId}：保留 {conflict.keptPath}，已跳过 {conflict.skippedPath}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          {state.diagnostics.length > 0 && (
            <Alert variant="warning" role="status">
              <strong className="block text-[12px] font-semibold">技能诊断</strong>
              <ul className="mt-1 space-y-0.5">
                {state.diagnostics.map(item => (
                  <li key={`${item.path}:${item.message}`}>{item.path}：{item.message}</li>
                ))}
              </ul>
            </Alert>
          )}
        </>
      )}
    </SettingSection>
  );
}
