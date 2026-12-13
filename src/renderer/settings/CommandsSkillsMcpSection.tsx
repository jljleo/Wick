import type { JSX } from 'react';
import { SettingSection } from '../components/ui/setting-row.tsx';

/**
 * Thin grouped shell for the Stage B management surface. Tickets 04 (commands), 05 (skills)
 * and 06 (MCP servers) mount their own blocks inside the matching group; this component stays
 * free of controls so it can never imply a capability that is not wired yet.
 */
export function CommandsSkillsMcpSection(): JSX.Element {
  return (
    <section className="settings-section">
      <header className="space-y-1">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">命令、技能与 MCP</h1>
        <p className="m-0 max-w-[640px] text-[14px] leading-relaxed text-[var(--text-secondary)]">
          受控命令、动态技能与外部 MCP Server 将在这里统一管理。所有本地写入与非只读调用仍须逐次审批。
        </p>
      </header>

      <SettingSection title="受控命令">
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
          后续提供总开关、OS 沙箱状态与只读免批 / 逐次审批 / 硬禁止三档说明。
        </p>
      </SettingSection>

      <SettingSection title="技能">
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
          后续列出只读内置技能与本地 SKILL.md 目录，并支持启停、刷新与重名冲突诊断。
        </p>
      </SettingSection>

      <SettingSection title="MCP Server">
        <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
          后续支持导入配置、测试连接、信任并启用，以及按单个工具精细管理。
        </p>
      </SettingSection>
    </section>
  );
}
