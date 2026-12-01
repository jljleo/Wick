import type { SettingsSection } from '../../electron/contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { useAppStore } from '../store/app-store.ts';

const copy = {
  screen: { title: '按需看屏', text: '未来可由你主动选择屏幕或窗口作为任务上下文，并可选择仅在内存中使用。' },
  'local-files': { title: '本地文件与授权', text: '未来可将交付物放入 ~/Documents/WALLA/，并由你明确授予文件夹写入权限；删除将通过废纸篓。' },
  'commands-skills-mcp': { title: '命令、技能与 MCP', text: '未来可在受控审批下使用命令和外部连接。' },
} as const;

export function UpcomingCapabilitySection({
  section,
}: {
  section: Extract<SettingsSection, 'screen' | 'local-files' | 'commands-skills-mcp'>;
}) {
  const workspace = useAppStore(state => state.workspace);

  return (
    <section className="settings-section space-y-5">
      <h1 className="m-0 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">{copy[section].title}</h1>
      <Card>
        <CardContent className="space-y-3 pt-5">
          <Badge variant="accent" className="preview-badge">
            即将推出
          </Badge>
          <p className="m-0 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{copy[section].text}</p>
        </CardContent>
      </Card>

      {section === 'commands-skills-mcp' && (
        <Card>
          <CardHeader>
            <CardTitle>内置 Skill</CardTitle>
          </CardHeader>
          <CardContent>
            {workspace?.skills.length ? (
              <div className="divide-y divide-[var(--border-subtle)]">
                {workspace.skills.map(skill => (
                  <div className="skill-row flex flex-col gap-1 py-2.5" key={skill.id}>
                    <strong className="text-[13.5px] font-medium text-[var(--text-primary)]">{skill.name}</strong>
                    <span className="text-[12.5px] text-[var(--text-secondary)]">{skill.description}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="m-0 text-[13px] text-[var(--text-secondary)]">暂无内置 Skill</p>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
