import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { LocalCapabilitiesState } from '../../local/local-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection, SettingsPageHeader } from '../components/ui/setting-row.tsx';

function addedDay(addedAt: string): string {
  const date = new Date(addedAt);
  return Number.isNaN(date.getTime()) ? addedAt : date.toISOString().slice(0, 10);
}

/**
 * Flat grouped controls for the local file sandbox: managed Artifact root, long-lived Folder
 * Grants and the safety boundary copy. Runtime grants and approvals stay inside Tasks.
 */
export function LocalFilesSettingsSection(): JSX.Element {
  const [state, setState] = useState<LocalCapabilitiesState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(true);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      const next = await getDesktopApi().getLocalCapabilitiesState();
      if (mounted.current) setState(next);
    } catch (caught) {
      if (mounted.current) setError(formatUiError(caught).message);
    } finally {
      if (mounted.current) setLoading(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, []);

  const mutate = async (
    action: () => Promise<LocalCapabilitiesState>,
    success: (next: LocalCapabilitiesState) => string,
  ) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const before = state?.folderGrants.length ?? 0;
      const next = await action();
      if (!mounted.current) return;
      setState(next);
      setNotice(next.folderGrants.length === before
        ? '未添加新的文件夹授权。'
        : success(next));
    } catch (caught) {
      if (mounted.current) setError(formatUiError(caught).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const reveal = async (path: string) => {
    setError('');
    setNotice('');
    try {
      await getDesktopApi().revealLocalPath({ path });
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="本地文件与授权"
        description="拖入或附带的本地文件默认只读；写入受管产物目录之外的文件夹时，后台任务必须先获得你的授权，删除一律经逐次审批移入系统废纸篓。"
        aside={<Badge variant={loading ? 'idle' : 'done'}>{loading ? '正在读取授权' : `${state?.folderGrants.length ?? 0} 个长期授权`}</Badge>}
      />

      {error && <Alert as="p">{error}</Alert>}
      {notice && <p role="status" className="settings-note m-0 text-[12px] text-[var(--text-secondary)]">{notice}</p>}

      <SettingSection
        title="受管产物目录"
        aside={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading || !state}
            onClick={() => state && void reveal(state.artifactRoot)}
          >
            在访达中显示
          </Button>
        }
      >
        <SettingRow
          label="每个后台任务独立可写"
          description="新建产物只会写入该任务自己的受管目录，删除任务时连同覆写备份一起清理，不会触碰你的真实文件夹。"
        >
          <code className="max-w-[260px] truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[12px] text-[var(--text-secondary)]" title={state?.artifactRoot ?? ''}>
            {state?.artifactRoot ?? '正在读取…'}
          </code>
        </SettingRow>
      </SettingSection>

      <SettingSection
        title="长期文件夹授权"
        aside={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading || busy}
            onClick={() => void mutate(
              () => getDesktopApi().addFolderGrant({}),
              () => '已添加长期文件夹授权。',
            )}
          >
            添加文件夹
          </Button>
        }
      >
        {state?.folderGrants.length ? (
          state.folderGrants.map(grant => (
            <SettingRow
              key={grant.id}
              className="items-start"
              label={<code className="block break-all text-[12px] text-[var(--text-primary)]" title={grant.path}>{grant.path}</code>}
              description={`添加于 ${addedDay(grant.addedAt)}`}
            >
              <span className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label={`在访达中显示 ${grant.path}`}
                  onClick={() => void reveal(grant.path)}
                >
                  在访达中显示
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  aria-label={`撤销 ${grant.path}`}
                  onClick={() => void mutate(
                    () => getDesktopApi().revokeFolderGrant({ grantId: grant.id }),
                    () => '已撤销该文件夹授权。',
                  )}
                >
                  撤销授权
                </Button>
              </span>
            </SettingRow>
          ))
        ) : (
          <p className="m-0 max-w-[620px] text-[12px] leading-relaxed text-[var(--text-secondary)]">
            尚未授权任何文件夹。后台任务需要写入你的目录时会先弹审批，你可以只批准本次任务，或长期授权并随时在这里撤销。
          </p>
        )}
      </SettingSection>

      <SettingSection title="安全边界">
        <details className="rounded-lg border border-[var(--border-subtle)] px-3 py-2">
          <summary className="cursor-pointer text-[12px] font-medium text-[var(--text-secondary)]">查看文件安全边界</summary>
          <ul className="m-0 mt-2 list-disc space-y-2 border-t border-[var(--border-subtle)] pt-2 pl-5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
            <li>系统根目录、用户主目录、系统目录、应用目录和 Wick 自己的数据目录永远不能授权。</li>
            <li>即使位于授权文件夹内，SSH、云凭据、钥匙串、Wick 认证与备份目录以及 .env 凭据文件也会被硬阻断。</li>
            <li>授权文件夹内既有文件首次覆写前会自动留下一份改前快照（上限 50 MiB），可在任务产物面板一键恢复；超过上限的操作需要逐次审批。</li>
            <li>任何删除都会先请求审批，再移入系统废纸篓；Wick 从不直接永久删除你的文件。</li>
          </ul>
        </details>
      </SettingSection>
    </section>
  );
}
