import type { JSX } from 'react';
import { CommandSettingsBlock } from './CommandSettingsBlock.tsx';
import { McpSettingsBlock } from './McpSettingsBlock.tsx';
import { SkillsSettingsBlock } from './SkillsSettingsBlock.tsx';
import { SettingsPageHeader } from '../components/ui/setting-row.tsx';

/**
 * Thin grouped shell for the Stage B management surface. Each capability block owns its controls;
 * this component stays free of state so it can never imply a capability that is not wired yet.
 */
export function CommandsSkillsMcpSection(): JSX.Element {
  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="命令、技能与 MCP"
        description="受控命令、动态技能与外部 MCP Server 在这里统一管理。所有本地写入与非只读调用仍须逐次审批。"
      />

      <nav aria-label="命令、技能与 MCP 页面导航" className="flex flex-wrap items-center gap-1.5 border-y border-[var(--border-subtle)] py-2">
        {[
          ['命令权限', '#settings-commands'],
          ['技能', '#settings-skills'],
          ['MCP Server', '#settings-mcp'],
        ].map(([label, href]) => (
          <a
            key={href}
            href={href}
            className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            {label}
          </a>
        ))}
      </nav>

      <div id="settings-commands" className="scroll-mt-4"><CommandSettingsBlock /></div>

      <div id="settings-skills" className="scroll-mt-4"><SkillsSettingsBlock /></div>

      <div id="settings-mcp" className="scroll-mt-4"><McpSettingsBlock /></div>
    </section>
  );
}
