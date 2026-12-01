import type { SettingsSection } from '../../electron/contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { useAppStore } from '../store/app-store.ts';

const titles = {
  screen: '按需看屏',
  'local-files': '本地文件与授权',
  'commands-skills-mcp': '命令、技能与 MCP',
} as const;

export function UpcomingCapabilitySection({
  section,
}: {
  section: Extract<SettingsSection, 'screen' | 'local-files' | 'commands-skills-mcp'>;
}) {
  const workspace = useAppStore(state => state.workspace);

  return (
    <section className="settings-section space-y-8">
      <div className="flex items-center gap-3">
        <h1 className="m-0 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">{titles[section]}</h1>
        <Badge variant="accent" className="preview-badge">
          即将推出
        </Badge>
      </div>

      {section === 'commands-skills-mcp' && (
        <section className="space-y-3">
          <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">内置 Skill</h2>
          {workspace?.skills.length ? (
            <div className="space-y-0.5">
              {workspace.skills.map(skill => (
                <div className="skill-row -mx-2 flex flex-col gap-0.5 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45" key={skill.id}>
                  <strong className="text-[13.5px] font-medium text-[var(--text-primary)]">{skill.name}</strong>
                  <span className="text-[12px] text-[var(--text-secondary)]">{skill.description}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="m-0 text-[13px] text-[var(--text-secondary)]">暂无内置 Skill</p>
          )}
        </section>
      )}
    </section>
  );
}
