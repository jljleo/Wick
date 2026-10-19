import { contextBridge, ipcRenderer } from 'electron';
import type { CodeLeadApi, BridgeResult } from './contract.ts';

type Channel =
  | 'status:get' | 'project:choose' | 'project:add' | 'project:get'
  | 'events:get' | 'source:get' | 'analysis:start' | 'task:execute' | 'task:accept'
  | 'memory:confirm' | 'document:import' | 'run:cancel'
  | 'agent:get' | 'agent:model' | 'providers:refresh' | 'providers:connect' | 'providers:reply' | 'providers:cancel' | 'providers:open' | 'providers:dismiss' | 'providers:disconnect';

async function call<T>(channel: Channel, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke(channel, input) as BridgeResult<T>;
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error('桌面应用返回了无效结果。');
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const api: CodeLeadApi = {
  getStatus: () => call('status:get'),
  getAgentState: () => call('agent:get'),
  selectModel: input => call('agent:model', input),
  refreshProviders: () => call('providers:refresh'),
  connectProvider: (provider, authType) => call('providers:connect', { provider, authType }),
  replyProviderAuth: value => call('providers:reply', { value }),
  cancelProviderAuth: () => call('providers:cancel'),
  dismissProviderAuth: () => call('providers:dismiss'),
  disconnectProvider: provider => call('providers:disconnect', { provider }),
  openProviderAuth: provider => call('providers:open', { provider }),
  chooseProject: () => call('project:choose'),
  addProject: input => call('project:add', input),
  getProject: id => call('project:get', { id }),
  getEvents: (id, after) => call('events:get', { id, after }),
  getSource: input => call('source:get', input),
  analyze: input => call('analysis:start', input),
  executeTask: input => call('task:execute', input),
  acceptTask: input => call('task:accept', input),
  confirmMemory: input => call('memory:confirm', input),
  importDocument: id => call('document:import', { id }),
  cancelRun: id => call('run:cancel', { id }),
};

contextBridge.exposeInMainWorld('codelead', api);
