import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AgentState, ThinkingLevel } from '../../pi-contract.ts';
import type { AgentDefinition, AgentDefinitionInput, SkillId, ToolId, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { NativeDialog } from '../components/native-dialog.tsx';
import { EmptyNote } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { roleLabels, toolLabels } from '../lib/format.ts';
import { nextThinkingLevel } from '../lib/model-selection.ts';
import { useShell } from '../stores/shell.ts';

const thinkingLabels: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
};

type Form = {
  name: string;
  role: AgentDefinition['role'];
  instructions: string;
  modelValue: string;
  thinkingLevel: ThinkingLevel;
  toolIds: ToolId[];
  skillIds: SkillId[];
};

function modelValue(model: AgentDefinition['model'] | undefined) {
  return model?.provider && model.model ? `${model.provider}/${model.model}` : '';
}

function blankForm(agent?: AgentDefinition): Form {
  return {
    name: agent?.name ?? '',
    role: agent?.role ?? 'specialist',
    instructions: agent?.instructions ?? '',
    modelValue: modelValue(agent?.model),
    thinkingLevel: agent?.model?.thinkingLevel ?? 'off',
    toolIds: agent?.toolIds ?? ['repository'],
    skillIds: agent?.skillIds ?? [],
  };
}

function AgentDefinitionDialog({ agent, agentState, workspace, open, onOpenChange }: {
  agent: AgentDefinition | null;
  agentState?: AgentState;
  workspace: WorkspaceSnapshot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const notify = useShell(state => state.notify);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(() => blankForm(agent ?? undefined));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(blankForm(agent ?? undefined));
      setError('');
    }
  }, [agent, open]);

  const models = useMemo(() => (agentState?.catalog ?? []).filter(provider => provider.configured).flatMap(provider =>
    provider.models.map(model => ({ value: `${provider.id}/${model.id}`, label: `${provider.name} · ${model.name}` }))), [agentState]);
  const saved = agent?.model;
  const missing = form.modelValue && !models.some(model => model.value === form.modelValue)
    ? `${form.modelValue} · 当前不可用（保留配置）` : null;
  const model = form.modelValue
    ? form.modelValue.split('/')
    : null;
  const modelId = model ? model.slice(1).join('/') : '';
  const levels = model ? agentState?.catalog.find(provider => provider.id === model[0])?.models.find(item => item.id === modelId)?.thinkingLevels ?? [] : [];
  const availableLevels: ThinkingLevel[] = levels.length ? levels : form.modelValue === modelValue(saved) && saved?.thinkingLevel ? [saved.thinkingLevel] : ['off'];

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    const input: AgentDefinitionInput & { id?: string } = {
      ...(agent ? { id: agent.id } : {}),
      name: form.name.trim(),
      role: form.role,
      instructions: form.instructions,
      model: model ? { provider: model[0]!, model: modelId, thinkingLevel: form.thinkingLevel } : null,
      toolIds: form.toolIds,
      skillIds: form.skillIds,
    };
    try {
      await api.saveAgentDefinition(input);
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
      onOpenChange(false);
      notify(agent ? 'Agent 配置已保存。' : 'Agent 已创建。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存 Agent 失败。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <NativeDialog id="definition-dialog" open={open} onOpenChange={onOpenChange} titleId="definition-title">
      <header className="dialog-heading"><h2 id="definition-title">Agent 配置</h2><button className="icon-button" type="button" data-close="definition-dialog" aria-label="关闭 Agent 配置" onClick={() => onOpenChange(false)}>×</button></header>
      <form id="definition-form" className="editor-body" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label htmlFor="definition-name">名称</label>
        <input id="definition-name" maxLength={80} required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />
        <label htmlFor="definition-role">职责类型</label>
        <select id="definition-role" value={form.role} disabled={!!agent?.builtin} onChange={event => setForm({ ...form, role: event.target.value as Form['role'] })}>
          <option value="specialist">领域 Agent</option>
          <option value="general">通用 Agent</option>
          <option value="manager">Manager</option>
        </select>
        <label htmlFor="definition-instructions">职责说明</label>
        <textarea id="definition-instructions" rows={3} maxLength={4000} value={form.instructions} onChange={event => setForm({ ...form, instructions: event.target.value })} />
        <label htmlFor="definition-model">模型</label>
        <select id="definition-model" value={form.modelValue} onChange={event => {
          const value = event.target.value;
          const entry = models.find(item => item.value === value);
          const selectedProvider = value ? value.split('/')[0] : '';
          const selectedModel = value ? value.split('/').slice(1).join('/') : '';
          const nextLevels = entry ? agentState?.catalog.find(provider => provider.id === selectedProvider)?.models.find(item => item.id === selectedModel)?.thinkingLevels ?? [] : [];
          setForm({
            ...form,
            modelValue: value,
            thinkingLevel: nextThinkingLevel(nextLevels, form.thinkingLevel),
          });
        }}>
          <option value="">使用新任务默认模型</option>
          {models.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          {missing ? <option value={form.modelValue}>{missing}</option> : null}
        </select>
        <label htmlFor="definition-thinking">思考等级</label>
        <select id="definition-thinking" value={model ? form.thinkingLevel : ''} disabled={!model} onChange={event => setForm({ ...form, thinkingLevel: event.target.value as ThinkingLevel })}>
          {model ? availableLevels.map(level => <option key={level} value={level}>{thinkingLabels[level] ?? level}</option>) : <option value="">跟随新任务默认模型</option>}
        </select>
        <fieldset>
          <legend>工具权限</legend>
          {(['repository', 'browser', 'delegate'] as const).map(tool => (
            <label key={tool}><input type="checkbox" name="tool" value={tool} checked={form.toolIds.includes(tool)} onChange={event => setForm({
              ...form,
              toolIds: event.target.checked ? [...form.toolIds, tool] : form.toolIds.filter(id => id !== tool),
            })} />{toolLabels[tool]}{tool === 'repository' ? '只读' : ''}</label>
          ))}
        </fieldset>
        <fieldset id="definition-skills">
          <legend>Skills</legend>
          {workspace.skills.map(skill => (
            <label key={skill.id}><input type="checkbox" name="skill" value={skill.id} checked={form.skillIds.includes(skill.id)} onChange={event => setForm({
              ...form,
              skillIds: event.target.checked ? [...form.skillIds, skill.id] : form.skillIds.filter(id => id !== skill.id),
            })} /> {skill.name}<small>{skill.description}</small></label>
          ))}
        </fieldset>
        <p className="muted small">保存影响以后加入任务的会话，已有参与者保留原配置。</p>
        <p id="definition-error" className="inline-error" role="alert" hidden={!error}>{error}</p>
        <div className="dialog-actions"><button className="button" type="button" data-close="definition-dialog" onClick={() => onOpenChange(false)}>取消</button><button id="definition-save" className="button primary" type="submit" disabled={saving}>{saving ? '保存中…' : '保存'}</button></div>
      </form>
    </NativeDialog>
  );
}

export function AgentsPage({ workspace, agentState, agentLoading, agentError }: {
  workspace: WorkspaceSnapshot;
  agentState?: AgentState;
  agentLoading: boolean;
  agentError: Error | null;
}) {
  const notify = useShell(state => state.notify);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AgentDefinition | null | undefined>(undefined);
  const [open, setOpen] = useState(false);

  function edit(agent: AgentDefinition | null) {
    setEditing(agent);
    setOpen(true);
  }

  return (
    <section id="page-agents">
      <header className="page-heading"><div><h1>Agent</h1><p className="muted">配置跨任务复用，会话按任务独立</p></div><button id="new-definition" className="button" type="button" onClick={() => edit(null)}><Plus aria-hidden="true" />新建 Agent</button></header>
      <p className="inline-error" role="alert" hidden={!agentError}>{agentError?.message}</p>
      <div id="definition-list" className="definition-list" aria-busy={agentLoading}>
        {workspace.agents.length ? workspace.agents.map(agent => {
          const role = roleLabels[agent.role] ?? agent.role;
          const configuredModel = agent.model ? `${agent.model.provider} / ${agent.model.model}` : '继承新任务默认模型';
          return (
            <article className={`definition-card${agent.archived ? ' archived' : ''}`} key={agent.id}>
              <div className="definition-main">
                <div className="definition-title"><strong>{agent.name}</strong>{agent.name === role ? null : <span className="role-tag">{role}</span>}{agent.archived ? <span className="archive-tag">已停用</span> : null}</div>
                <p>{agent.instructions || '未设置附加职责'}</p>
                <div className="definition-meta"><span>模型 · {configuredModel}</span><span>工具 · {agent.toolIds.map(id => toolLabels[id] ?? id).join('、') || '无'}</span><span>Skills · {agent.skillIds.length}</span></div>
              </div>
              <div className="definition-actions">
                <button className="button" type="button" data-definition-edit={agent.id} onClick={() => edit(agent)}>配置</button>
                {agent.builtin ? null : <button className="button" type="button" data-definition-archive={agent.id} onClick={async () => {
                  try {
                    await api.archiveAgentDefinition({ id: agent.id, archived: !agent.archived });
                    await queryClient.invalidateQueries({ queryKey: ['workspace'] });
                  } catch (error) {
                    notify(error instanceof Error ? error.message : '更新 Agent 状态失败。');
                  }
                }}>{agent.archived ? '启用' : '停用'}</button>}
              </div>
            </article>
          );
        }) : <EmptyNote>暂无 Agent 配置</EmptyNote>}
      </div>
      <AgentDefinitionDialog agent={editing ?? null} agentState={agentState} workspace={workspace} open={open} onOpenChange={next => { setOpen(next); if (!next) setEditing(undefined); }} />
    </section>
  );
}
