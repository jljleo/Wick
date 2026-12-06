// Pure data: no zod, electron or node imports, so the sandboxed preload bundle stays tiny.
import type { GoalLeadApi } from './contract.ts';
// Every GoalLeadApi invoke method declares its channel, how preload packs its arguments and
// which UI scope must be re-synced after a successful call.
export type IpcPackArgs = 'none' | 'single' | 'provider' | 'providerAuthType' | 'authReply' | 'optionalEmptyObject';
export type IpcSyncScope = 'workspace' | 'agent' | 'browser';
export type IpcManifestEntry = { channel: string; packArgs: IpcPackArgs; syncScope?: IpcSyncScope };

export const IPC_MANIFEST = {
  getWorkspace: { channel: 'workspace:get', packArgs: 'none' },
  getTask: { channel: 'tasks:get', packArgs: 'single' },
  createTask: { channel: 'tasks:create', packArgs: 'single', syncScope: 'workspace' },
  renameTask: { channel: 'tasks:rename', packArgs: 'single', syncScope: 'workspace' },
  archiveTask: { channel: 'tasks:archive', packArgs: 'single', syncScope: 'workspace' },
  sendTaskMessage: { channel: 'tasks:send', packArgs: 'single', syncScope: 'workspace' },
  getTaskSubmission: { channel: 'tasks:submission', packArgs: 'single' },
  reviewBrowserOutcome: { channel: 'tasks:review-browser-outcome', packArgs: 'single', syncScope: 'workspace' },
  pauseTask: { channel: 'tasks:pause', packArgs: 'single', syncScope: 'workspace' },
  cancelTask: { channel: 'tasks:cancel', packArgs: 'single', syncScope: 'workspace' },
  exitTask: { channel: 'tasks:exit', packArgs: 'single', syncScope: 'workspace' },
  deleteTask: { channel: 'tasks:delete', packArgs: 'single', syncScope: 'workspace' },
  interveneTask: { channel: 'tasks:intervene', packArgs: 'single', syncScope: 'workspace' },
  respondToTaskRequest: { channel: 'tasks:answer', packArgs: 'single', syncScope: 'workspace' },
  respondToTaskPlan: { channel: 'tasks:plan', packArgs: 'single', syncScope: 'workspace' },
  getTaskScreenshot: { channel: 'tasks:screenshot', packArgs: 'single' },
  getUsage: { channel: 'usage:get', packArgs: 'optionalEmptyObject' },
  reportRendererEvent: { channel: 'diagnostics:renderer', packArgs: 'single' },
  getAgentState: { channel: 'agent:get', packArgs: 'none' },
  selectModel: { channel: 'agent:model', packArgs: 'single', syncScope: 'agent' },
  refreshProviders: { channel: 'providers:refresh', packArgs: 'none', syncScope: 'agent' },
  connectProvider: { channel: 'providers:connect', packArgs: 'providerAuthType', syncScope: 'agent' },
  replyProviderAuth: { channel: 'providers:reply', packArgs: 'authReply', syncScope: 'agent' },
  cancelProviderAuth: { channel: 'providers:cancel', packArgs: 'none', syncScope: 'agent' },
  dismissProviderAuth: { channel: 'providers:dismiss', packArgs: 'none', syncScope: 'agent' },
  disconnectProvider: { channel: 'providers:disconnect', packArgs: 'provider', syncScope: 'agent' },
  openProviderAuth: { channel: 'providers:open', packArgs: 'provider' },
  testProviderConnection: { channel: 'providers:test', packArgs: 'single' },
  revealAppDirectory: { channel: 'app:reveal-directory', packArgs: 'single' },
  getBrowserTree: { channel: 'browser:tree', packArgs: 'none' },
  getBrowserBridgeInfo: { channel: 'browser:bridge-info', packArgs: 'none' },
  respondBrowserPairing: { channel: 'browser:respond-pairing', packArgs: 'single', syncScope: 'browser' },
  revokeBrowserPairing: { channel: 'browser:revoke-pairing', packArgs: 'single', syncScope: 'browser' },
  revealBrowserExtension: { channel: 'browser:reveal-extension', packArgs: 'none' },
  focusBrowserTab: { channel: 'browser:focus-tab', packArgs: 'single', syncScope: 'browser' },
  openBrowserTab: { channel: 'browser:open-tab', packArgs: 'single', syncScope: 'browser' },
  getCompanionState: { channel: 'window:companion-state', packArgs: 'none' },
  setCompanionMode: { channel: 'window:companion-mode', packArgs: 'single' },
  setCompanionHotkey: { channel: 'window:companion-hotkey', packArgs: 'single' },
  setCompanionVisible: { channel: 'window:companion-visible', packArgs: 'single' },
  resetCompanionPosition: { channel: 'window:companion-reset-position', packArgs: 'none' },
  moveCompanion: { channel: 'window:companion-move', packArgs: 'single' },
  resizeCompanion: { channel: 'window:companion-resize', packArgs: 'single' },
  showCompanionMenu: { channel: 'window:companion-menu', packArgs: 'none' },
  setCompanionDraftDirty: { channel: 'window:companion-draft-dirty', packArgs: 'single' },
  setAppPreferences: { channel: 'window:app-preferences', packArgs: 'single' },
  openMainWindow: { channel: 'window:main-open', packArgs: 'single' },
  acknowledgeCompanionHandoff: { channel: 'window:handoff-ack', packArgs: 'single' },
  openExternalUrl: { channel: 'window:open-external', packArgs: 'single' },
  getScreenSettings: { channel: 'screen:get-settings', packArgs: 'none' },
  setScreenSettings: { channel: 'screen:set-settings', packArgs: 'single', syncScope: 'workspace' },
  getScreenPermission: { channel: 'screen:get-permission', packArgs: 'none' },
  openScreenPermissionSettings: { channel: 'screen:open-permission', packArgs: 'none' },
  listScreenWindows: { channel: 'screen:list-windows', packArgs: 'none' },
  captureScreen: { channel: 'screen:capture', packArgs: 'single' },
  stageImageAttachment: { channel: 'screen:stage-image', packArgs: 'single' },
  getStagedImages: { channel: 'screen:staged-images', packArgs: 'single' },
  adoptStagedImages: { channel: 'screen:adopt-images', packArgs: 'single' },
  discardStagedImage: { channel: 'screen:discard-image', packArgs: 'single' },
} as const satisfies Record<Exclude<keyof GoalLeadApi, 'onCompanionEvent' | 'getPathForFile'>, IpcManifestEntry>;

export const IPC_EVENTS = {
  companionEvent: 'window:companion-event',
} as const;

export type IpcMethod = keyof typeof IPC_MANIFEST;
export type IpcChannel = (typeof IPC_MANIFEST)[IpcMethod]['channel'];
