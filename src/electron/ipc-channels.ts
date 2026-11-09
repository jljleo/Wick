import type { GoalLeadApi } from './contract.ts';

export const IPC_CHANNELS = {
  getProjects: 'projects:list',
  getWorkspace: 'workspace:get',
  getTask: 'tasks:get',
  createTask: 'tasks:create',
  addTaskAgent: 'tasks:join',
  sendTaskMessage: 'tasks:send',
  pauseTask: 'tasks:pause',
  cancelTask: 'tasks:cancel',
  exitTask: 'tasks:exit',
  deleteTask: 'tasks:delete',
  interveneTask: 'tasks:intervene',
  respondToTaskRequest: 'tasks:answer',
  respondToTaskPlan: 'tasks:plan',
  getTaskScreenshot: 'tasks:screenshot',
  getUsage: 'usage:get',
  reportRendererEvent: 'diagnostics:renderer',
  saveAgentDefinition: 'definitions:save',
  archiveAgentDefinition: 'definitions:archive',
  chooseProjectDirectory: 'project:choose',
  addProject: 'project:add',
  deleteProject: 'project:delete',
  getAgentState: 'agent:get',
  selectModel: 'agent:model',
  refreshProviders: 'providers:refresh',
  connectProvider: 'providers:connect',
  replyProviderAuth: 'providers:reply',
  cancelProviderAuth: 'providers:cancel',
  dismissProviderAuth: 'providers:dismiss',
  disconnectProvider: 'providers:disconnect',
  openProviderAuth: 'providers:open',
} as const satisfies Record<keyof GoalLeadApi, string>;

export type IpcMethod = keyof typeof IPC_CHANNELS;
export type IpcChannel = (typeof IPC_CHANNELS)[IpcMethod];
