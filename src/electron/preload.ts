import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { GoalLeadApi, BridgeResult, CompanionEvent, AppTheme } from './contract.ts';
import { IPC_CHANNELS, IPC_EVENTS, type IpcChannel } from './ipc-channels.ts';

const cspNonce = process.argv.find(value => value.startsWith('--goallead-csp-nonce='))
  ?.slice('--goallead-csp-nonce='.length) ?? '';
const themeArg = process.argv.find(value => value.startsWith('--goallead-initial-theme='))?.slice('--goallead-initial-theme='.length);
const initialTheme: AppTheme = themeArg === 'light' ? 'light' : 'dark';

async function call<T>(channel: IpcChannel, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke(channel, input) as BridgeResult<T>;
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error('桌面应用返回了无效结果。');
  if (!result.ok) {
    const error = Object.assign(new Error(result.error.message), { code: result.error.code });
    error.name = result.error.code;
    throw error;
  }
  return result.value;
}

const api: GoalLeadApi & { cspNonce: string; initialTheme: AppTheme } = {
  cspNonce, initialTheme,
  getWorkspace: () => call(IPC_CHANNELS.getWorkspace),
  getTask: input => call(IPC_CHANNELS.getTask, input),
  createTask: input => call(IPC_CHANNELS.createTask, input),
  renameTask: input => call(IPC_CHANNELS.renameTask, input),
  archiveTask: input => call(IPC_CHANNELS.archiveTask, input),
  sendTaskMessage: input => call(IPC_CHANNELS.sendTaskMessage, input),
  getTaskSubmission: input => call(IPC_CHANNELS.getTaskSubmission, input),
  reviewBrowserOutcome: input => call(IPC_CHANNELS.reviewBrowserOutcome, input),
  pauseTask: input => call(IPC_CHANNELS.pauseTask, input),
  cancelTask: input => call(IPC_CHANNELS.cancelTask, input),
  exitTask: input => call(IPC_CHANNELS.exitTask, input),
  deleteTask: input => call(IPC_CHANNELS.deleteTask, input),
  interveneTask: input => call(IPC_CHANNELS.interveneTask, input),
  respondToTaskPlan: input => call(IPC_CHANNELS.respondToTaskPlan, input),
  respondToTaskRequest: input => call(IPC_CHANNELS.respondToTaskRequest, input),
  getTaskScreenshot: input => call(IPC_CHANNELS.getTaskScreenshot, input),
  getUsage: input => call(IPC_CHANNELS.getUsage, input ?? {}),
  reportRendererEvent: input => call(IPC_CHANNELS.reportRendererEvent, input),
  getAgentState: () => call(IPC_CHANNELS.getAgentState),
  selectModel: input => call(IPC_CHANNELS.selectModel, input),
  refreshProviders: () => call(IPC_CHANNELS.refreshProviders),
  connectProvider: (provider, authType) => call(IPC_CHANNELS.connectProvider, { provider, authType }),
  replyProviderAuth: value => call(IPC_CHANNELS.replyProviderAuth, { value }),
  cancelProviderAuth: () => call(IPC_CHANNELS.cancelProviderAuth),
  dismissProviderAuth: () => call(IPC_CHANNELS.dismissProviderAuth),
  disconnectProvider: provider => call(IPC_CHANNELS.disconnectProvider, { provider }),
  openProviderAuth: provider => call(IPC_CHANNELS.openProviderAuth, { provider }),
  testProviderConnection: input => call(IPC_CHANNELS.testProviderConnection, input),
  revealAppDirectory: input => call(IPC_CHANNELS.revealAppDirectory, input),
  getBrowserTree: () => call(IPC_CHANNELS.getBrowserTree),
  getBrowserBridgeInfo: () => call(IPC_CHANNELS.getBrowserBridgeInfo),
  respondBrowserPairing: input => call(IPC_CHANNELS.respondBrowserPairing, input),
  revokeBrowserPairing: input => call(IPC_CHANNELS.revokeBrowserPairing, input),
  revealBrowserExtension: () => call(IPC_CHANNELS.revealBrowserExtension),
  focusBrowserTab: input => call(IPC_CHANNELS.focusBrowserTab, input),
  openBrowserTab: input => call(IPC_CHANNELS.openBrowserTab, input),
  getCompanionState: () => call(IPC_CHANNELS.getCompanionState),
  setCompanionMode: input => call(IPC_CHANNELS.setCompanionMode, input),
  setCompanionHotkey: input => call(IPC_CHANNELS.setCompanionHotkey, input),
  setCompanionVisible: input => call(IPC_CHANNELS.setCompanionVisible, input),
  resetCompanionPosition: () => call(IPC_CHANNELS.resetCompanionPosition),
  moveCompanion: input => call(IPC_CHANNELS.moveCompanion, input),
  resizeCompanion: input => call(IPC_CHANNELS.resizeCompanion, input),
  showCompanionMenu: () => call(IPC_CHANNELS.showCompanionMenu),
  setCompanionDraftDirty: input => call(IPC_CHANNELS.setCompanionDraftDirty, input),
  setAppPreferences: input => call(IPC_CHANNELS.setAppPreferences, input),
  openMainWindow: input => call(IPC_CHANNELS.openMainWindow, input),
  openExternalUrl: input => call(IPC_CHANNELS.openExternalUrl, input),
  onCompanionEvent: listener => {
    const wrapped = (_event: IpcRendererEvent, payload: CompanionEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_EVENTS.companionEvent, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_EVENTS.companionEvent, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('goallead', api);
