import type { JSX } from 'react';
import type { SettingsSection } from '../../electron/contract.ts';
import { Box, Command, Folder, Globe, Keyboard, Monitor, Settings } from 'reicon-react';
import { ModelUsageSection } from './ModelUsageSection.tsx';
import { GeneralSection } from './GeneralSection.tsx';
import { HotkeyCompanionSection } from './HotkeyCompanionSection.tsx';
import { BrowserSection } from './BrowserSection.tsx';
import { UpcomingCapabilitySection } from './UpcomingCapabilitySection.tsx';

export interface SettingsViewProps { section: SettingsSection; onSelectSection: (section: SettingsSection) => void }
const groups = [
  { title: '基础', items: [
    { id: 'model-usage', label: '模型与用量', Icon: Box, color: 'ic-amber' }, { id: 'general', label: '通用', Icon: Settings, color: 'ic-slate' },
    { id: 'hotkey-companion', label: '快捷键与伴侣', Icon: Keyboard, color: 'ic-blue' },
  ] },
  { title: 'WALLA 能力', items: [
    { id: 'browser', label: '日常浏览器', Icon: Globe, color: 'ic-green' }, { id: 'screen', label: '按需看屏', Icon: Monitor, color: 'ic-blue' },
    { id: 'local-files', label: '本地文件与授权', Icon: Folder, color: 'ic-amber' }, { id: 'commands-skills-mcp', label: '命令、技能与 MCP', Icon: Command, color: 'ic-rose' },
  ] },
] as const;
export function SettingsView({ section, onSelectSection }: SettingsViewProps): JSX.Element {
  return <div className="settings-layout"><nav className="settings-nav" aria-label="设置分组">{groups.map(group => <section key={group.title}><h2>{group.title}</h2>{group.items.map(({ id, label, Icon, color }) => <button type="button" key={id} aria-current={section === id ? 'page' : undefined} onClick={() => onSelectSection(id)}><span className={`settings-icon ${color}`}><Icon aria-hidden="true" /></span>{label}</button>)}</section>)}</nav>
    <main className="settings-content walla-dot-canvas">{section === 'model-usage' ? <ModelUsageSection /> : section === 'general' ? <GeneralSection /> : section === 'hotkey-companion' ? <HotkeyCompanionSection /> : section === 'browser' ? <BrowserSection /> : <UpcomingCapabilitySection section={section} />}</main>
  </div>;
}
