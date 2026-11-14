import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AgentState, PiModelSelection, ThinkingLevel } from '../../../pi-contract.ts';
import type { TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { nextThinkingLevel } from '../../lib/model-selection.ts';
import { nextChoiceIndex } from '../../lib/ui-settings.ts';
import { useShell, type SendTransaction } from '../../stores/shell.ts';
import { taskMessageSubmission } from './task-message-gate.ts';

const thinkingLabels: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
};

const CREATE_UNCERTAIN_KEY = `codelead-create-uncertain-v1`;

function initialCreateUncertain() {
  try {
    return localStorage.getItem(CREATE_UNCERTAIN_KEY)?.trim().slice(0, 160) || null;
  } catch {
    return null;
  }
}

function definitelyNotCreated(cause: unknown) {
  if (!(cause instanceof Error) || !('code' in cause)) return false;
  const code = String((cause as { code?: unknown }).code ?? '');
  return code === 'INVALID_INPUT' || /^GOALLEAD_4\d\d$/.test(code);
}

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
  const openTask = useShell(state => state.openTask);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const openSettings = useShell(state => state.openSettings);
  const notify = useShell(state => state.notify);
  const setDraft = useShell(state => state.setDraft);
  const clearDraftIfUnchanged = useShell(state => state.clearDraftIfUnchanged);
  const beginSend = useShell(state => state.beginSend);
  const updateSend = useShell(state => state.updateSend);
  const clearSend = useShell(state => state.clearSend);
  const confirmExecution = useConfirmExecution();
  const queryClient = useQueryClient();
  const { shouldSend } = useUiSettings();
  const [title, setTitle] = useState('');
  const [selection, setSelection] = useState<PiModelSelection | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createUncertain, setCreateUncertain] = useState<string | null>(initialCreateUncertain);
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
  const refreshing = !!agentState?.backgroundRefresh;
  const blocked = !workspace || !agentState || agentLoading || !!workspace.busy
    || (!!agentState.configurationLocked && !refreshing);
  const blockedMessage = workspace?.busy
    ? '另一项任务正在执行。可以先编辑草稿，等它结束或暂停后再创建。'
    : !workspace
      ? '任务列表尚未读取，暂不能创建。'
      : agentLoading
        ? '模型配置加载中，请稍候。'
        : !agentState
          ? '模型配置尚未就绪，请稍候。'
          : agentState.configurationLocked && !refreshing
            ? '模型设置正在保存或认证中；完成或取消后才能创建任务。'
            : '';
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
      if (kind === 'model' && !event.shiftKey && document.activeElement?.id !== 'manage-providers') {
        const menu = event.currentTarget;
        setTimeout(() => menu.querySelector<HTMLElement>('#manage-providers')?.focus(), 0);
        return;
      }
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

  function rememberCreateUncertain(title: string) {
    setCreateUncertain(title);
    try { localStorage.setItem(CREATE_UNCERTAIN_KEY, title); } catch { /* The current session still stays blocked. */ }
  }

  function resolveCreateUncertain() {
    try {
      localStorage.removeItem(CREATE_UNCERTAIN_KEY);
      setCreateUncertain(null);
      setError('');
    } catch {
      setError('无法保存核对结果；请在当前窗口保持关闭后重新打开本对话框再试。');
    }
  }

  useEffect(() => {
    if (!open) return;
    setError('');
    setSelection(null);
    selectionInitialized.current = false;
  }, [open]); // Agent/workspace refresh must not overwrite the task-local draft.

  useEffect(() => {
    if (!open || selectionInitialized.current) return;
    const next = agentState?.settings.agent ?? null;
    if (!next) return;
    setSelection({ ...next });
    selectionInitialized.current = true;
  }, [agentState, open]);

  useEffect(() => {
    if (!selection) return;
    const nextLevel = nextThinkingLevel(levels, selection.thinkingLevel);
    if (nextLevel !== selection.thinkingLevel) setSelection({ ...selection, thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'] });
  }, [levels, selection]);

  async function submit() {
    if (busy || createUncertain || workspace?.busy) return;
    if (!workspace) {
      setError('任务列表尚未读取，暂不能创建。');
      return;
    }
    if (blocked) {
      setError(agentLoading ? '模型配置加载中，请稍候。' : '模型配置尚未就绪，请稍候。');
      return;
    }
    const value = title.trim();
    if (!value) {
      setError('请填写网页任务');
      return;
    }
    if (value.length > 160) {
      setError('任务内容不能超过 160 字');
      return;
    }
    if (!ready(agentState, selection)) {
      setError('请先连接任务实际使用的 Agent 模型');
      return;
    }
    setModelOpen(false);
    setThinkingOpen(false);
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
    let created: TaskSummary | null = null;
    let transaction: SendTransaction | null = null;
    try {
      created = await api.createTask({ title: value, model: selection ?? undefined });
      const task = created;
      queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current && !current.tasks.some(item => item.id === task.id)
        ? { ...current, tasks: [...current.tasks, task] }
        : current);
      const draftKey = `${created.id}/${created.primarySessionId}`;
      transaction = {
        kind: 'message',
        requestId: crypto.randomUUID(),
        taskId: created.id,
        sessionId: created.primarySessionId,
        draftKey,
        text: value,
        originalDraft: title,
        messageBaseline: 0,
        phase: 'sending',
        error: '',
      };
      setDraft(draftKey, title);
      const draftRevision = useShell.getState().draftRevisions[draftKey] ?? 0;
      if (!beginSend(transaction)) {
        setOpen(false);
        openTask(created.id);
        notify('任务已创建，但本地首次发送状态无法保存；原稿已保留，本次消息未发送。');
        return;
      }
      let cause: unknown;
      try {
        await api.sendTaskMessage({
          taskId: created.id,
          sessionId: created.primarySessionId,
          text: value,
          requestId: transaction.requestId,
        });
      } catch (error) {
        cause = error;
      }
      const checked = transaction;
      const outcome = await taskMessageSubmission(checked);
      if (outcome === 'applied') {
        if (!clearSend(checked.draftKey, checked.requestId)) {
          setOpen(false);
          openTask(created.id);
          notify('首次消息已确认提交，但本地发送事务无法清除；请保持任务打开并稍后核对。');
          return;
        }
        clearDraftIfUnchanged(checked.draftKey, checked.originalDraft, draftRevision);
        setTitle('');
        setOpen(false);
        enterTaskSpace(created.id);
        return;
      }
      if (outcome === 'not-applied' && cause) {
        if (!clearSend(checked.draftKey, checked.requestId)) {
          setOpen(false);
          openTask(created.id);
          notify('任务已创建，但本地首次发送事务无法清除；请保持任务打开并稍后核对。');
          return;
        }
        setOpen(false);
        openTask(created.id);
        const failure = cause instanceof Error ? `：${cause.message}` : '';
        notify(`任务已创建，但首次发送未生效${failure}；原稿已保留。`);
        return;
      }
      const failure = cause instanceof Error ? `：${cause.message}` : '';
      const message = outcome === 'not-applied'
        ? `任务已创建，但宿主返回成功后未能确认首次发送${failure}`
        : outcome === 'ambiguous'
          ? `任务已创建，但首次发送证据与当前请求不一致${failure}`
          : `任务已创建，但首次发送结果未确认${failure}`;
      const persisted = updateSend(checked.draftKey, checked.requestId, { phase: 'uncertain', error: message });
      setOpen(false);
      openTask(created.id);
      notify(persisted ? `${message}；原稿已保留。` : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '创建任务失败。';
      if (created) {
        setOpen(false);
        openTask(created.id);
        notify(`任务已创建，但本地发送状态异常：${message}。先检查该任务记录，再决定是否补发。`);
      } else if (definitelyNotCreated(cause)) {
        setError(message);
      } else {
        rememberCreateUncertain(value);
        setError(`无法确认任务是否创建：${message}。请关闭并检查任务列表，再决定是否重新创建。`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (next || !busy) setOpen(next); }}>
      <DialogContent id="new-task-dialog" className="new-task-dialog" aria-labelledby="new-task-title" aria-describedby="new-task-description" aria-busy={busy} showCloseButton={false}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={event => { if (busy) event.preventDefault(); }}
        onOpenAutoFocus={event => {
        event.preventDefault();
        textarea.current?.focus();
      }}>
        <DialogHeader className="new-task-heading">
          <DialogTitle id="new-task-title">创建新任务</DialogTitle>
          <DialogClose asChild>
            <button className="icon-button" type="button" data-close="new-task-dialog" aria-label="关闭新建任务" disabled={busy}><X className="icon" aria-hidden="true" /></button>
          </DialogClose>
        </DialogHeader>
        <form id="chat-form" className="new-task-form" aria-label="创建新任务" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="new-task-body">
            <div id="new-task-uncertain" role="alert" hidden={!createUncertain}>
              <div>
                <strong>上次创建“{createUncertain}”的结果未确认。</strong>
                <p>{error || '请先在任务列表核对是否已有该任务；确认没有后才能再次创建。'}</p>
              </div>
              <button id="dismiss-create-uncertain" type="button" disabled={busy} onClick={resolveCreateUncertain}>我已核对，没有该任务</button>
            </div>
            <div className="new-task-field">
              <label htmlFor="message">你想让 Agent 完成什么？</label>
              <Textarea ref={textarea} id="message" rows={5} maxLength={160} className="new-task-message" placeholder="例如：调研 10 家 AI Agent 创业公司，收集产品与融资信息…" aria-label="新任务内容" readOnly={busy} value={title} onChange={event => { setTitle(event.target.value); setError(''); }} onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void submit(); } }} />
              <small>使用自然语言描述目标；由 Browser Agent 执行。</small>
            </div>
            <div className="new-task-field-grid">
              <div className="new-task-field">
                <label id="model-field-label">模型</label>
                <div className="model-picker" id="model-picker">
                  <Popover open={modelOpen} onOpenChange={next => { setModelOpen(next); if (next) setThinkingOpen(false); }}>
                    <PopoverTrigger asChild>
                      <Button id="model-trigger" variant="outline" className="model-trigger" aria-haspopup="dialog" aria-expanded={modelOpen} aria-controls="model-popover" aria-labelledby="model-field-label model-trigger-label" aria-busy={agentLoading} disabled={blocked || busy} onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        setModelOpen(true);
                        requestAnimationFrame(() => document.getElementById('model-search')?.focus());
                      }} aria-describedby={blockedMessage ? 'new-task-busy' : undefined}>
                        <strong id="model-trigger-label">{agentLoading ? '加载模型…' : !models.length ? '无可用模型' : usable && selectedModel ? selectedModel.name : selection?.model ? `不可用 · ${selectedModel?.name ?? selection.model}` : '尚未选择模型'}</strong><ChevronDown className="model-caret" aria-hidden="true" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent id="model-popover" className="model-popover" hidden={!modelOpen} onOpenAutoFocus={event => { event.preventDefault(); document.getElementById('model-search')?.focus(); }} onKeyDown={event => handleMenuKey('model', event)} sideOffset={8} align="start" collisionPadding={8}>
                      <label className="model-search"><Search className="icon" aria-hidden="true" /><input id="model-search" type="search" placeholder="搜索模型" autoComplete="off" aria-label="搜索模型" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.nativeEvent.isComposing || event.keyCode === 229) return; if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setModelOpen(false); document.getElementById('model-trigger')?.focus(); } }} /></label>
                      <div id="model-list" className="model-list" role="listbox" aria-label="可用模型">
                        {filtered.length ? filtered.map(option => {
                          const selected = option.value === selection?.provider + '/' + selection?.model;
                          return <button id={`model-option-${models.indexOf(option)}`} className={`model-option${selected ? ' selected' : ''}`} key={option.value} type="button" role="option" aria-selected={selected} data-provider={option.provider} data-model={option.model} onClick={() => {
                            const nextLevel = nextThinkingLevel(option.levels, selection?.thinkingLevel);
                            setSelection({ provider: option.provider, model: option.model, thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'] });
                            setModelOpen(false);
                          }}><span className="model-option-name">{option.label}</span><span className="model-check">{selected ? <Check className="icon" aria-hidden="true" /> : null}</span></button>;
                        }) : <div className="model-empty">{query ? '没有匹配的模型' : '还没有已连接的模型'}{!query ? <button type="button" id="connect-first-provider" onClick={() => { setModelOpen(false); setOpen(false); openSettings('providers'); }}>连接供应商 <ArrowUpRight className="icon" aria-hidden="true" /></button> : null}</div>}
                      </div>
                      <button id="manage-providers" className="model-manage" type="button" onClick={() => { setModelOpen(false); setOpen(false); openSettings('providers'); }}>模型设置 <ArrowUpRight className="icon" aria-hidden="true" /></button>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
              <div className="new-task-field">
                <label id="thinking-field-label">思考等级</label>
                <div className="thinking-picker" id="thinking-picker">
                  <Popover open={thinkingOpen} onOpenChange={next => { setThinkingOpen(next); if (next) setModelOpen(false); }}>
                    <PopoverTrigger asChild>
                      <Button id="thinking-trigger" variant="outline" className="thinking-trigger" aria-haspopup="dialog" aria-expanded={thinkingOpen} aria-controls="thinking-popover" aria-labelledby="thinking-field-label thinking-trigger-value" aria-busy={agentLoading} disabled={blocked || busy || !selectedModel || levels.length <= 1} onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        setThinkingOpen(true);
                        requestAnimationFrame(() => document.querySelector<HTMLElement>('#thinking-list .selected')?.focus());
                      }} aria-describedby={blockedMessage ? 'new-task-busy' : undefined}>
                        <span id="thinking-trigger-value">{thinkingLabels[effectiveLevel] ?? effectiveLevel}</span><ChevronDown className="model-caret" aria-hidden="true" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent id="thinking-popover" className="thinking-popover" hidden={!thinkingOpen} onOpenAutoFocus={event => { event.preventDefault(); document.querySelector<HTMLElement>('#thinking-list .selected')?.focus(); }} onKeyDown={event => handleMenuKey('thinking', event)} sideOffset={8} align="start" collisionPadding={8}>
                      <div className="thinking-heading">思考等级</div>
                      <div id="thinking-list" className="thinking-list" role="listbox" aria-label="思考等级">
                        {levels.map(level => <button id={`thinking-option-${level}`} className={`thinking-option${level === effectiveLevel ? ' selected' : ''}`} key={level} type="button" role="option" aria-selected={level === effectiveLevel} data-thinking-level={level} onClick={() => { setSelection(current => current ? { ...current, thinkingLevel: level as PiModelSelection['thinkingLevel'] } : current); setThinkingOpen(false); }}><span>{thinkingLabels[level] ?? level}</span><span>{level === effectiveLevel ? <Check className="icon" aria-hidden="true" /> : null}</span></button>)}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            </div>
            <DialogDescription id="new-task-description">创建后进入任务空间。Browser Agent 可以先澄清问题或提交计划。</DialogDescription>
            <p id="new-task-busy" className="muted small" role="status" hidden={!blockedMessage}>{blockedMessage}</p>
            <p id="new-task-error" className="inline-error" role="alert" hidden={!error || !!createUncertain}>{error}</p>
          </div>
          <footer className="new-task-footer">
            <DialogClose asChild><Button variant="outline" type="button" data-close="new-task-dialog" disabled={busy}>取消</Button></DialogClose>
            <Button id="send" type="submit" aria-describedby={`new-task-description${blockedMessage ? ' new-task-busy' : ''}`} disabled={busy || blocked || !!createUncertain || !!workspace?.busy}>{busy ? '创建中…' : '创建并发送'} <ArrowUpRight className="icon" aria-hidden="true" /></Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
