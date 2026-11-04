import { contextBridge, ipcRenderer } from 'electron';
import type { GoalLeadApi, BridgeResult } from './contract.ts';

type Channel =
  | 'projects:list' | 'project:choose' | 'project:add' | 'project:delete' | 'workspace:get'
  | 'tasks:create' | 'tasks:get' | 'tasks:join' | 'tasks:send' | 'tasks:pause' | 'tasks:cancel' | 'tasks:exit' | 'tasks:delete' | 'tasks:intervene'
  | 'tasks:plan' | 'tasks:answer' | 'tasks:screenshot' | 'usage:get' | 'definitions:save' | 'definitions:archive'
  | 'diagnostics:renderer'
  | 'agent:get' | 'agent:model' | 'providers:refresh' | 'providers:connect' | 'providers:reply' | 'providers:cancel' | 'providers:open' | 'providers:dismiss' | 'providers:disconnect';

async function call<T>(channel: Channel, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke(channel, input) as BridgeResult<T>;
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error('桌面应用返回了无效结果。');
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const api: GoalLeadApi = {
  getProjects: () => call('projects:list'),
  getWorkspace: () => call('workspace:get'),
  getTask: input => call('tasks:get', input),
  createTask: input => call('tasks:create', input),
  addTaskAgent: input => call('tasks:join', input),
  sendTaskMessage: input => call('tasks:send', input),
  pauseTask: input => call('tasks:pause', input),
  cancelTask: input => call('tasks:cancel', input),
  exitTask: input => call('tasks:exit', input),
  deleteTask: input => call('tasks:delete', input),
  interveneTask: input => call('tasks:intervene', input),
  respondToTaskPlan: input => call('tasks:plan', input),
  respondToTaskRequest: input => call('tasks:answer', input),
  getTaskScreenshot: input => call('tasks:screenshot', input),
  getUsage: input => call('usage:get', input ?? {}),
  reportRendererEvent: input => call('diagnostics:renderer', input),
  saveAgentDefinition: input => call('definitions:save', input),
  archiveAgentDefinition: input => call('definitions:archive', input),
  chooseProjectDirectory: () => call('project:choose'),
  addProject: input => call('project:add', input),
  deleteProject: input => call('project:delete', input),
  getAgentState: () => call('agent:get'),
  selectModel: input => call('agent:model', input),
  refreshProviders: () => call('providers:refresh'),
  connectProvider: (provider, authType) => call('providers:connect', { provider, authType }),
  replyProviderAuth: value => call('providers:reply', { value }),
  cancelProviderAuth: () => call('providers:cancel'),
  dismissProviderAuth: () => call('providers:dismiss'),
  disconnectProvider: provider => call('providers:disconnect', { provider }),
  openProviderAuth: provider => call('providers:open', { provider }),
};

contextBridge.exposeInMainWorld('goallead', api);
