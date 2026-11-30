import { useRef, useState, type JSX } from 'react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { SettingsSection } from '../../electron/contract.ts';
import { useAppStore } from '../store/app-store.ts';
import { TaskSidebar } from './TaskSidebar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { PermanentChatView } from './PermanentChatView.tsx';
import type { ComposerDraft, PendingSubmission } from './TaskComposer.tsx';
import './workbench.css';

export interface WorkbenchViewProps {
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onOpenSettings: (section?: SettingsSection) => void;
  todoPanelOpen?: boolean;
  onOpenQuickLook?: (taskId: string) => void;
}

export function WorkbenchView({ selectedTaskId, onSelectTask, onOpenSettings, todoPanelOpen = true, onOpenQuickLook }: WorkbenchViewProps): JSX.Element {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const selected = workspace?.tasks.find(task => task.id === selectedTaskId);
  const refresh = useAppStore(state => state.refreshWorkspace);
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const submissions = useRef<Record<string, PendingSubmission | undefined>>({});
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const create = async (title = '新任务', initialText = '') => {
    if (creating) return;
    setCreating(true); setCreateError('');
    try { const task = await getDesktopApi().createTask({ title, operationId: crypto.randomUUID() }); if (initialText) setDrafts(current => ({ ...current, [task.id]: { text: initialText } })); await refresh(); onSelectTask(task.id); }
    catch (caught) { setCreateError(formatUiError(caught).message); }
    finally { setCreating(false); }
  };
  return <div className="workbench">
    <main className="workbench-main">
      {(!agent?.available || !agent.settings.agent.provider) && <div className="workbench-onboarding" role="status">
        <span>配置模型后，WALLA 就可以开始工作。</span><button type="button" onClick={() => onOpenSettings('model-usage')}>配置模型</button>
      </div>}
      {selected ? <TaskDetail key={selected.id} task={selected} onSelectTask={onSelectTask} onOpenQuickLook={onOpenQuickLook} draft={drafts[selected.id] ?? { text: '' }} onDraftChange={draft => setDrafts(current => ({ ...current, [selected.id]: draft }))} submissions={submissions} /> : <PermanentChatView onSelectTask={onSelectTask} onOpenQuickLook={onOpenQuickLook} onCreateStarter={(title, text) => void create(title, text)} />}
    </main>
    {todoPanelOpen && <TaskSidebar selectedTaskId={selectedTaskId} onSelectTask={onSelectTask} onCreate={() => void create()} creating={creating} error={createError} />}
  </div>;
}
