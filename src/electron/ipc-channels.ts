import type { GoalLeadApi } from './contract.ts';

export type GoalLeadInvokeMethod = Exclude<keyof GoalLeadApi, 'onCompanionEvent'>;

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
  testProviderConnection: 'providers:test',
  revealAppDirectory: 'app:reveal-directory',
  getBrowserTree: 'browser:tree',
  getBrowserBridgeInfo: 'browser:bridge-info',
  respondBrowserPairing: 'browser:respond-pairing',
  revokeBrowserPairing: 'browser:revoke-pairing',
  revealBrowserExtension: 'browser:reveal-extension',
  focusBrowserTab: 'browser:focus-tab',
  openBrowserTab: 'browser:open-tab',
  getCompanionState: 'window:companion-state',
  setCompanionMode: 'window:companion-mode',
  setCompanionHotkey: 'window:companion-hotkey',
  setCompanionVisible: 'window:companion-visible',
  resetCompanionPosition: 'window:companion-reset-position',
  moveCompanion: 'window:companion-move',
  resizeCompanion: 'window:companion-resize',
  showCompanionMenu: 'window:companion-menu',
  setCompanionDraftDirty: 'window:companion-draft-dirty',
  setAppPreferences: 'window:app-preferences',
  openMainWindow: 'window:main-open',
  openExternalUrl: 'window:open-external',
} as const satisfies Record<GoalLeadInvokeMethod, string>;

export const IPC_EVENTS = {
  companionEvent: 'window:companion-event',
} as const;

export type IpcMethod = keyof typeof IPC_CHANNELS;
export type IpcChannel = (typeof IPC_CHANNELS)[IpcMethod];
export type IpcEventMethod = keyof typeof IPC_EVENTS;
export type IpcEventChannel = (typeof IPC_EVENTS)[IpcEventMethod];
