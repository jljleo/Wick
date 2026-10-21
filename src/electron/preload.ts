import { contextBridge, ipcRenderer } from 'electron';
import type { CodeLeadApi, BridgeResult } from './contract.ts';

type Channel =
  | 'project:delete' | 'session:delete' | 'workspace:destination' | 'workspace:create'
  | 'window:flush-result'
  | 'workspace:rename' | 'workspace:capability'
  | 'status:get' | 'project:choose' | 'project:add' | 'project:get'
  | 'workspace:choose' | 'workspace:add' | 'workspace:list' | 'workspace:status' | 'workspace:get'
  | 'session:list' | 'session:new' | 'session:rename' | 'session:draft' | 'session:model' | 'session:visit' | 'session:archive'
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
  onBeforeClose: save => {
    ipcRenderer.on('window:flush', async (_event, token: string) => {
      let saved = false;
      try { saved = await save(); } catch { /* The window must remain open on storage failure. */ }
      try { await call('window:flush-result', { token, saved }); }
      catch { /* An expired close token keeps the window open; it is not a renderer failure. */ }
    });
  },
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
  deleteProject:id=>call('project:delete',{id}),
  deleteSession:input=>call('session:delete',input),
  chooseWorktreePath:()=>call('workspace:destination'),
  workspaceCapability:(id,workspaceId)=>call('workspace:capability',{id,workspaceId}),
  createWorkspace:input=>call('workspace:create',input),
  chooseProject: () => call('project:choose'),
  addProject: input => call('project:add', input),
  getProject: (id,sessionId) => call('project:get', { id,sessionId }),
  listWorkspaces:id=>call('workspace:list',{id}),
  getWorkspace:(id,workspaceId)=>call('workspace:get',{id,workspaceId}),
  renameWorkspace:input=>call('workspace:rename',input),
  workspaceStatus:(id,workspaceId)=>call('workspace:status',{id,workspaceId}),
  chooseWorkspace:()=>call('workspace:choose'),
  addWorkspace:input=>call('workspace:add',input),
  listSessions:(id,workspaceId)=>call('session:list',{id,workspaceId}),
  newSession:input=>call('session:new',input),
  renameSession:input=>call('session:rename',input),
  saveSessionDraft:input=>call('session:draft',input),
  setSessionModel:input=>call('session:model',input),
  visitSession:input=>call('session:visit',input),
  archiveSession:input=>call('session:archive',input),
  getEvents: (id,after,sessionId) => call('events:get',{id,after,sessionId}),
  getSource: input => call('source:get', input),
  analyze: input => call('analysis:start', input),
  executeTask: input => call('task:execute', input),
  acceptTask: input => call('task:accept', input),
  confirmMemory: input => call('memory:confirm', input),
  importDocument: id => call('document:import', { id }),
  cancelRun: (id,sessionId,runId) => call('run:cancel', { id,sessionId,runId }),
};

contextBridge.exposeInMainWorld('codelead', api);
