import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AgentState, PiModelSelection, ThinkingLevel } from '../../../pi-contract.ts';
import type { TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { nextThinkingLevel } from '../../lib/model-selection.ts';
import { nextChoiceIndex } from '../../lib/ui-settings.ts';
import { useShell } from '../../stores/shell.ts';

const thinkingLabels: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
};

type ModelChoice = { provider: string; model: string; label: string; levels: ThinkingLevel[]; value: string };

function choices(state: AgentState | undefined): ModelChoice[] {
  return (state?.catalog ?? []).filter(provider => provider.configured).flatMap(provider =>
    provider.models.map(model => ({
      provider: provider.id,
      model: model.id,
      label: `${provider.name} · ${model.name}`,
      levels: model.thinkingLevels,
      value: `${provider.id}/${model.id}`,
    })));
}

function ready(state: AgentState | undefined, selection: PiModelSelection | null) {
  if (!state || !selection?.provider || !selection.model) return false;
  return state.catalog.some(provider => provider.id === selection.provider && provider.configured && provider.models.some(model => model.id === selection.model));
}

export function NewTaskDialog({ workspace, agentState, agentLoading }: {
  workspace?: WorkspaceSnapshot;
  agentState?: AgentState;
  agentLoading: boolean;
}) {
  const open = useShell(state => state.newTaskOpen);
  const setOpen = useShell(state => state.setNewTaskOpen);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const openTask = useShell(state => state.openTask);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const openSettings = useShell(state => state.openSettings);
  const notify = useShell(state => state.notify);
  const confirmExecution = useConfirmExecution();
  const queryClient = useQueryClient();
  const { shouldSend } = useUiSettings();
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [selection, setSelection] = useState<PiModelSelection | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createUncertain, setCreateUncertain] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const latestWorkspace = useRef(workspace);
  const selectionInitialized = useRef(false);
  latestWorkspace.current = workspace;

  const models = useMemo(() => choices(agentState), [agentState]);
  const provider = agentState?.catalog.find(item => item.id === selection?.provider);
  const selectedModel = provider?.models.find(item => item.id === selection?.model);
  const usable = ready(agentState, selection);
  const levels = selectedModel?.thinkingLevels ?? [];
  const effectiveLevel = nextThinkingLevel(levels, selection?.thinkingLevel);
  const blocked = agentLoading || !!agentState?.locked || !!agentState?.configurationLocked;
  const filtered = models.filter(option => `${option.label} ${option.model}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  function buttons(selector: string) {
    return [...(document.querySelectorAll<HTMLButtonElement>(selector))];
  }

  function moveMenu(selector: string, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End') {
    const current = buttons(selector);
    if (!current.length) return;
    const index = nextChoiceIndex(current.indexOf(document.activeElement as HTMLButtonElement), key, current.length);
    current[index]?.focus();
  }

  function handleMenuKey(kind: 'model' | 'thinking', event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const list = kind === 'model' ? '#model-list [role="option"]' : '#thinking-list [role="option"]';
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (kind === 'model') setModelOpen(false);
      else setThinkingOpen(false);
      requestAnimationFrame(() => document.getElementById(kind === 'model' ? 'model-trigger' : 'thinking-trigger')?.focus());
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      if (kind === 'model') setModelOpen(false);
      else setThinkingOpen(false);
      if (event.shiftKey) {
        document.getElementById(kind === 'model' ? 'model-trigger' : 'thinking-trigger')?.focus();
        return;
      }
      const candidates = kind === 'model'
        ? ['thinking-trigger', 'send', 'message']
        : ['send', 'message'];
      const target = candidates.map(id => document.getElementById(id)).find(element => element instanceof HTMLElement && !('disabled' in element && element.disabled));
      target?.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      moveMenu(list, event.key as 'ArrowDown' | 'ArrowUp' | 'Home' | 'End');
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && (event.target as HTMLElement).getAttribute('role') === 'option') {
      event.preventDefault();
      (event.target as HTMLElement).click();
    }
  }

  useEffect(() => {
    if (!open) return;
    setError('');
    setCreateUncertain(false);
    setProjectId(selectedProjectId || workspace?.projects[0]?.id || '');
    setSelection(null);
    selectionInitialized.current = false;
  }, [open]); // Agent/workspace refresh must not overwrite the task-local draft.

  useEffect(() => {
    if (!open || selectionInitialized.current) return;
    const general = workspace?.agents.find(agent => agent.builtin && agent.role === 'general')?.model;
    const next = general ?? agentState?.settings.agent ?? null;
    if (!next) return;
    setSelection({ ...next });
    selectionInitialized.current = true;
  }, [agentState, open, workspace?.agents]);

  useEffect(() => {
    if (!selection) return;
    const nextLevel = nextThinkingLevel(levels, selection.thinkingLevel);
    if (nextLevel !== selection.thinkingLevel) setSelection({ ...selection, thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'] });
  }, [levels, selection]);

  async function submit() {
    if (busy || createUncertain || workspace?.busy) return;
    const value = title.trim();
    if (!projectId || !value) {
      setError('请选择项目并填写任务');
      return;
    }
    if (!ready(agentState, selection)) {
      setError('请先连接任务实际使用的 Agent 模型');
      return;
    }
    setBusy(true);
    setError('');
    if (!await confirmExecution()) {
      setBusy(false);
      textarea.current?.focus();
      return;
    }
    while (queryClient.isFetching({ queryKey: ['workspace'] })) {
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    if (createUncertain || latestWorkspace.current?.busy) {
      if (latestWorkspace.current?.busy) setError('另一项任务正在执行，请等待它结束或暂停后再创建。');
      setBusy(false);
      return;
    }
    if (!latestWorkspace.current?.projects.some(project => project.id === projectId)) {
      setError('所选项目已不存在，请重新选择后再创建。');
      setBusy(false);
      return;
    }
    let created: TaskSummary | null = null;
    try {
      created = await api.createTask({ projectId, title: value, model: selection ?? undefined });
      await api.sendTaskMessage({ taskId: created.id, text: value });
      const task = created;
      queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current && !current.tasks.some(item => item.id === task.id)
        ? { ...current, tasks: [...current.tasks, task] }
        : current);
      setTitle('');
      setOpen(false);
      enterTaskSpace(created.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '创建任务失败。';
      setCreateUncertain(true);
      if (created) {
        setOpen(false);
        openTask(created.id);
        notify(`任务已创建，但首次发送状态未确认：${message}。先检查该任务记录，再决定是否补发。`);
      } else {
        setError(`无法确认任务是否创建：${message}。请关闭并检查任务列表，再决定是否重新创建。`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent id="new-task-dialog" className="new-task-dialog" aria-labelledby="new-task-title" aria-describedby="new-task-description" showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault();
        textarea.current?.focus();
      }}>
        <DialogHeader className="new-task-heading">
          <DialogTitle id="new-task-title">创建新任务</DialogTitle>
          <DialogClose asChild>
            <button className="icon-button" type="button" data-close="new-task-dialog" aria-label="关闭新建任务"><X aria-hidden="true" /></button>
          </DialogClose>
        </DialogHeader>
        <form id="chat-form" className="new-task-form" aria-label="创建新任务" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="new-task-body">
            <div className="new-task-field">
              <label id="new-project-label" htmlFor="new-project">任务所在项目</label>
              <Select value={projectId} onValueChange={value => { setProjectId(value); setError(''); setCreateUncertain(false); }}>
                <SelectTrigger id="new-project" aria-labelledby="new-project-label" aria-busy={agentLoading}>
                  <SelectValue placeholder="选择项目" />
                </SelectTrigger>
                <SelectContent>
                  {workspace?.projects.map(project => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="new-task-field">
              <label htmlFor="message">你想让 Agent 完成什么？</label>
              <Textarea ref={textarea} id="message" rows={5} maxLength={20000} className="new-task-message" placeholder="例如：调研 10 家 AI Agent 创业公司，收集产品与融资信息…" aria-label="新任务内容" value={title} onChange={event => { setTitle(event.target.value); setError(''); setCreateUncertain(false); }} onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void submit(); } }} />
              <small>使用自然语言描述目标；默认由通用 Agent 开始，需要时再邀请其他 Agent。</small>
            </div>
            <div className="new-task-field-grid">
              <div className="new-task-field">
                <label id="model-field-label">模型</label>
                <div className="model-picker" id="model-picker">
                  <Popover open={modelOpen} onOpenChange={next => { setModelOpen(next); if (next) setThinkingOpen(false); }}>
                    <PopoverTrigger asChild>
                      <Button id="model-trigger" variant="outline" className="model-trigger" aria-haspopup="dialog" aria-expanded={modelOpen} aria-controls="model-popover" aria-labelledby="model-field-label model-trigger-label" aria-busy={agentLoading} disabled={blocked} onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        setModelOpen(true);
                        requestAnimationFrame(() => document.getElementById('model-search')?.focus());
                      }}>
                        <strong id="model-trigger-label">{agentLoading ? '加载模型…' : !models.length ? '无可用模型' : usable && selectedModel ? selectedModel.name : selection?.model ? `不可用 · ${selectedModel?.name ?? selection.model}` : '尚未选择模型'}</strong><ChevronDown className="model-caret" aria-hidden="true" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent id="model-popover" className="model-popover" hidden={!modelOpen} onOpenAutoFocus={event => { event.preventDefault(); document.getElementById('model-search')?.focus(); }} onKeyDown={event => handleMenuKey('model', event)} sideOffset={8}>
                      <label className="model-search"><Search aria-hidden="true" /><input id="model-search" type="search" placeholder="搜索模型" autoComplete="off" aria-label="搜索模型" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setModelOpen(false); document.getElementById('model-trigger')?.focus(); } }} /></label>
                      <div id="model-list" className="model-list" role="listbox" aria-label="可用模型">
                        {filtered.length ? filtered.map(option => {
                          const selected = option.value === selection?.provider + '/' + selection?.model;
                          return <button id={`model-option-${models.indexOf(option)}`} className={`model-option${selected ? ' selected' : ''}`} key={option.value} type="button" role="option" aria-selected={selected} data-provider={option.provider} data-model={option.model} onClick={() => {
                            const nextLevel = nextThinkingLevel(option.levels, selection?.thinkingLevel);
                            setSelection({ provider: option.provider, model: option.model, thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'] });
                            setModelOpen(false);
                            requestAnimationFrame(() => document.getElementById('model-trigger')?.focus());
                          }}><span className="model-option-name">{option.label}</span><span className="model-check">{selected ? <Check aria-hidden="true" /> : null}</span></button>;
                        }) : <div className="model-empty">{query ? '没有匹配的模型' : '还没有已连接的模型'}{!query ? <button type="button" id="connect-first-provider" onClick={() => { setModelOpen(false); setOpen(false); openSettings('providers'); }}>连接供应商 <ArrowUpRight aria-hidden="true" /></button> : null}</div>}
                      </div>
                      <button id="manage-providers" className="model-manage" type="button" onClick={() => { setModelOpen(false); setOpen(false); openSettings('providers'); }}>模型设置 <ArrowUpRight aria-hidden="true" /></button>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
              <div className="new-task-field">
                <label id="thinking-field-label">Thinking Level</label>
                <div className="thinking-picker" id="thinking-picker">
                  <Popover open={thinkingOpen} onOpenChange={next => { setThinkingOpen(next); if (next) setModelOpen(false); }}>
                    <PopoverTrigger asChild>
                      <Button id="thinking-trigger" variant="outline" className="thinking-trigger" aria-haspopup="dialog" aria-expanded={thinkingOpen} aria-controls="thinking-popover" aria-labelledby="thinking-field-label thinking-trigger-value" aria-busy={agentLoading} disabled={blocked || !selectedModel || levels.length <= 1} onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        setThinkingOpen(true);
                        requestAnimationFrame(() => document.querySelector<HTMLElement>('#thinking-list .selected')?.focus());
                      }}>
                        <span id="thinking-trigger-value">{thinkingLabels[effectiveLevel] ?? effectiveLevel}</span><ChevronDown className="model-caret" aria-hidden="true" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent id="thinking-popover" className="thinking-popover" hidden={!thinkingOpen} onOpenAutoFocus={event => { event.preventDefault(); document.querySelector<HTMLElement>('#thinking-list .selected')?.focus(); }} onKeyDown={event => handleMenuKey('thinking', event)} sideOffset={8}>
                      <div className="thinking-heading">思考等级</div>
                      <div id="thinking-list" className="thinking-list" role="listbox" aria-label="思考等级">
                        {levels.map(level => <button id={`thinking-option-${level}`} className={`thinking-option${level === effectiveLevel ? ' selected' : ''}`} key={level} type="button" role="option" aria-selected={level === effectiveLevel} data-thinking-level={level} onClick={() => { setSelection(current => current ? { ...current, thinkingLevel: level as PiModelSelection['thinkingLevel'] } : current); setThinkingOpen(false); requestAnimationFrame(() => document.getElementById('thinking-trigger')?.focus()); }}><span>{thinkingLabels[level] ?? level}</span><span>{level === effectiveLevel ? <Check aria-hidden="true" /> : null}</span></button>)}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            </div>
            <DialogDescription id="new-task-description">创建后进入任务空间。通用 Agent 可以先澄清问题、提交计划，再按需邀请多个 Agent。</DialogDescription>
            <p id="new-task-busy" className="muted small" role="status" hidden={!workspace?.busy}>另一项任务正在执行。可以先编辑草稿，等它结束或暂停后再创建。</p>
            <p id="new-task-error" className="inline-error" role="alert" hidden={!error}>{error}</p>
          </div>
          <footer className="new-task-footer">
            <DialogClose asChild><Button variant="outline" type="button" data-close="new-task-dialog">取消</Button></DialogClose>
            <Button id="send" type="submit" disabled={busy || createUncertain || !!workspace?.busy}>{busy ? '创建中…' : '创建并发送'} <ArrowUpRight aria-hidden="true" /></Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
