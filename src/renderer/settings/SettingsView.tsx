import { useEffect, useRef, useState, type JSX } from 'react';
import { Box, Command, Folder, Globe, Keyboard, Microphone, Monitor, Settings } from 'reicon-react';
import type { SettingsSection } from '../../electron/contract.ts';
import type { PiSettings } from '../../pi/pi-contract.ts';
import { cn } from '../lib/cn.ts';
import { useAppStore } from '../store/app-store.ts';
import { ModelUsageSection, type ModelDraftState } from './ModelUsageSection.tsx';
import { GeneralSection } from './GeneralSection.tsx';
import { HotkeyCompanionSection } from './HotkeyCompanionSection.tsx';
import { BrowserSection } from './BrowserSection.tsx';
import { CommandsSkillsMcpSection } from './CommandsSkillsMcpSection.tsx';
import { ScreenSettingsSection } from './ScreenSettingsSection.tsx';
import { VoiceSettingsSection } from './VoiceSettingsSection.tsx';
import { LocalFilesSettingsSection } from './LocalFilesSettingsSection.tsx';
import { UpcomingCapabilitySection } from './UpcomingCapabilitySection.tsx';

export interface SettingsViewProps {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  modelTaskId?: string;
}

const groups = [
  {
    title: '基础',
    items: [
      { id: 'model-usage', label: '模型与用量', Icon: Box, colorClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' },
      { id: 'general', label: '通用', Icon: Settings, colorClass: 'bg-[rgba(132,146,166,0.16)] text-[var(--icon-slate)]' },
      { id: 'hotkey-companion', label: '灵动岛与快捷键', Icon: Keyboard, colorClass: 'bg-[rgba(77,130,197,0.16)] text-[var(--icon-blue)]' },
    ],
  },
  {
    title: 'WALLA 能力',
    items: [
      { id: 'browser', label: '日常浏览器', Icon: Globe, colorClass: 'bg-[rgba(60,197,135,0.16)] text-[var(--status-green)]' },
      { id: 'screen', label: '看屏与桌面操控', Icon: Monitor, colorClass: 'bg-[rgba(77,130,197,0.16)] text-[var(--icon-blue)]' },
      { id: 'voice', label: '语音交互', Icon: Microphone, colorClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' },
      { id: 'local-files', label: '本地文件与授权', Icon: Folder, colorClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' },
      { id: 'commands-skills-mcp', label: '命令、技能与 MCP', Icon: Command, colorClass: 'bg-[var(--danger-soft)] text-[var(--status-red)]' },
    ],
  },
] as const;

function toDraftState(source: PiSettings, agentOverride?: PiSettings['agent']): ModelDraftState {
  return {
    settings: agentOverride ? { ...source, agent: agentOverride } : source,
    timeoutInput: String(source.timeoutMinutes),
    maxTurnsInput: String(source.maxTurns),
    dirty: false,
  };
}

export function SettingsView({ section, onSelectSection, modelTaskId }: SettingsViewProps): JSX.Element {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  // 任务级模型设置回显目标任务当前模型，而不是全局默认。
  const taskModel = modelTaskId
    ? workspace?.tasks.find(task => task.id === modelTaskId)?.participants[0]?.model
    : undefined;
  const [modelDraft, setModelDraft] = useState<ModelDraftState | null>(() =>
    agent ? toDraftState(agent.settings, taskModel) : null,
  );
  const agentSettingsKey = JSON.stringify(agent?.settings);
  const taskModelKey = JSON.stringify(taskModel ?? null);
  useEffect(() => {
    if (!agent) return;
    setModelDraft(current => (!current || !current.dirty ? toDraftState(agent.settings, taskModel) : current));
  }, [agentSettingsKey, taskModelKey]);

  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [section]);

  return (
    <div className="settings-layout grid h-full min-h-0 grid-cols-[196px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] md:grid-cols-[236px_minmax(0,1fr)]">
      <nav
        className="settings-nav h-full min-h-0 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-5"
        aria-label="设置分组"
      >
        <div className="flex flex-col gap-5">
          {groups.map(group => (
            <section key={group.title} className="space-y-1">
              <h2 className="m-0 px-2.5 pb-1 text-[12px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                {group.title}
              </h2>
              {group.items.map(({ id, label, Icon, colorClass }) => {
                const active = section === id;
                return (
                  <button
                    type="button"
                    key={id}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onSelectSection(id)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
                      active
                        ? 'border-[var(--accent-solid)]/25 bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                        : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    <span className={cn('settings-icon inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', colorClass)}>
                      <Icon size={15} aria-hidden="true" />
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      </nav>

      <main ref={contentRef} className="settings-content walla-dot-canvas h-full min-h-0 overflow-y-auto px-6 py-7 md:px-10 md:py-8">
        <div className="mx-auto w-full max-w-[780px]">
          {section === 'model-usage' ? (
            <ModelUsageSection
              draft={modelDraft}
              setDraft={setModelDraft}
              modelTaskId={modelTaskId}
              onResetDraft={() => {
                if (agent) setModelDraft(toDraftState(agent.settings, taskModel));
              }}
            />
          ) : section === 'general' ? (
            <GeneralSection />
          ) : section === 'hotkey-companion' ? (
            <HotkeyCompanionSection onOpenVoiceSettings={() => onSelectSection('voice')} />
          ) : section === 'browser' ? (
            <BrowserSection />
          ) : section === 'screen' ? (
            <ScreenSettingsSection />
          ) : section === 'voice' ? (
            <VoiceSettingsSection onOpenHotkeys={() => onSelectSection('hotkey-companion')} />
          ) : section === 'local-files' ? (
            <LocalFilesSettingsSection />
          ) : section === 'commands-skills-mcp' ? (
            <CommandsSkillsMcpSection />
          ) : (
            <UpcomingCapabilitySection section={section} />
          )}
        </div>
      </main>
    </div>
  );
}
