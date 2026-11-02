import { contextBridge, ipcRenderer } from 'electron';
import type { GoalLeadApi, BridgeResult } from './contract.ts';

type Channel =
  | 'projects:list' | 'project:get' | 'project:choose' | 'project:add' | 'project:delete'
  | 'agents:create' | 'agents:start' | 'agents:exit' | 'agents:delete' | 'agents:detail' | 'agents:send' | 'agents:cancel' | 'agents:pause' | 'agents:intervene'
  | 'plans:respond' | 'requests:respond' | 'events:get' | 'screenshots:get'
  | 'agent:get' | 'agent:model' | 'providers:refresh' | 'providers:connect' | 'providers:reply' | 'providers:cancel' | 'providers:open' | 'providers:dismiss' | 'providers:disconnect';

async function call<T>(channel: Channel, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke(channel, input) as BridgeResult<T>;
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error('桌面应用返回了无效结果。');
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const api: GoalLeadApi = {
  getProjects: () => call('projects:list'),
  getProject: id => call('project:get', { id }),
  chooseProjectDirectory: () => call('project:choose'),
  addProject: input => call('project:add', input),
  deleteProject: input => call('project:delete', input),
  createAgent: input => call('agents:create', input),
  startAgent: input => call('agents:start', input),
  exitAgent: input => call('agents:exit', input),
  deleteAgent: input => call('agents:delete', input),
  getAgentDetail: input => call('agents:detail', input),
  sendAgentMessage: input => call('agents:send', input),
  cancelAgentRun: input => call('agents:cancel', input),
  pauseAgent: input => call('agents:pause', input),
  interveneAgent: input => call('agents:intervene', input),
  respondToPlan: input => call('plans:respond', input),
  respondToRequest: input => call('requests:respond', input),
  getEvents: input => call('events:get', input),
  getScreenshot: input => call('screenshots:get', input),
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
