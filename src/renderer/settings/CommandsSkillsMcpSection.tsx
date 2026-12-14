import type { JSX } from 'react';
import { CommandSettingsBlock } from './CommandSettingsBlock.tsx';
import { McpSettingsBlock } from './McpSettingsBlock.tsx';
import { SkillsSettingsBlock } from './SkillsSettingsBlock.tsx';

/**
 * Thin grouped shell for the Stage B management surface. Each capability block owns its controls;
 * this component stays free of state so it can never imply a capability that is not wired yet.
 */
export function CommandsSkillsMcpSection(): JSX.Element {
  return (
    <section className="settings-section">
      <header className="space-y-1">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">命令、技能与 MCP</h1>
        <p className="m-0 max-w-[640px] text-[14px] leading-relaxed text-[var(--text-secondary)]">
          受控命令、动态技能与外部 MCP Server 在这里统一管理。所有本地写入与非只读调用仍须逐次审批。
        </p>
      </header>

      <CommandSettingsBlock />

      <SkillsSettingsBlock />

      <McpSettingsBlock />
    </section>
  );
}
