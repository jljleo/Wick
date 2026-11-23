import type { GoalLeadApi } from './contract.ts';

export const IPC_CHANNELS = {
  getWorkspace: 'workspace:get',
  getTask: 'tasks:get',
  createTask: 'tasks:create',
  renameTask: 'tasks:rename',
  archiveTask: 'tasks:archive',
  sendTaskMessage: 'tasks:send',
  getTaskSubmission: 'tasks:submission',
  reviewBrowserOutcome: 'tasks:review-browser-outcome',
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
  getAgentState: 'agent:get',
  selectModel: 'agent:model',
  refreshProviders: 'providers:refresh',
  connectProvider: 'providers:connect',
  replyProviderAuth: 'providers:reply',
  cancelProviderAuth: 'providers:cancel',
  dismissProviderAuth: 'providers:dismiss',
  disconnectProvider: 'providers:disconnect',
  openProviderAuth: 'providers:open',
  getBrowserTree: 'browser:tree',
  getBrowserBridgeInfo: 'browser:bridge-info',
  focusBrowserTab: 'browser:focus-tab',
  openBrowserTab: 'browser:open-tab',
} as const satisfies Record<keyof GoalLeadApi, string>;

export type IpcMethod = keyof typeof IPC_CHANNELS;
export type IpcChannel = (typeof IPC_CHANNELS)[IpcMethod];
