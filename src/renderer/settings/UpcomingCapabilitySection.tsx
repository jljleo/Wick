import type { SettingsSection } from '../../electron/contract.ts';
import { useAppStore } from '../store/app-store.ts';

const copy = {
  screen: { title: '按需看屏', text: '未来可由你主动选择屏幕或窗口作为任务上下文，并可选择仅在内存中使用。' },
  'local-files': { title: '本地文件与授权', text: '未来可将交付物放入 ~/Documents/WALLA/，并由你明确授予文件夹写入权限；删除将通过废纸篓。' },
  'commands-skills-mcp': { title: '命令、技能与 MCP', text: '未来可在受控审批下使用命令和外部连接。' },
} as const;

export function UpcomingCapabilitySection({ section }: { section: Extract<SettingsSection, 'screen' | 'local-files' | 'commands-skills-mcp'> }) {
  const workspace = useAppStore(state => state.workspace);
  return <section className="settings-section"><h1>{copy[section].title}</h1><div className="settings-card"><strong className="preview-badge">Phase 2 即将上线</strong><p>{copy[section].text}</p></div>
    {section === 'commands-skills-mcp' && <div className="settings-card"><h2>内置 Skill</h2>{workspace?.skills.map(skill => <div className="skill-row" key={skill.id}><strong>{skill.name}</strong><span>{skill.description}</span></div>)}</div>}
  </section>;
}
