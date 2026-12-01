import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC_CHANNELS, IPC_EVENTS } from '../src/electron/ipc-channels.ts';

test('IPC channel catalog 只公开任务、用量、诊断、浏览器桥接和模型认证动作', () => {
  const expected = {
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
  };
  const expectedEvents = {
    companionEvent: 'window:companion-event',
  };
  const channels = Object.values(IPC_CHANNELS);
  const events = Object.values(IPC_EVENTS);

  assert.deepEqual(IPC_CHANNELS, expected);
  assert.deepEqual(IPC_EVENTS, expectedEvents);
  assert.equal(channels.length, 48);
  assert.equal(events.length, 1);
  assert.equal(new Set(channels).size, channels.length, '不同动作不得共享同一 channel');
  assert.equal(new Set(events).size, events.length, '不同事件不得共享同一 channel');
  for (const eventChannel of events) {
    assert.equal(channels.includes(eventChannel as never), false, `推送事件不得与 invoke 通道复用: ${eventChannel}`);
  }
  for (const [key, channel] of [...Object.entries(IPC_CHANNELS), ...Object.entries(IPC_EVENTS)]) {
    const combined = `${key} ${channel}`.toLowerCase();
    for (const forbidden of ['cdp', 'debugger', 'close', 'remove']) {
      assert.equal(combined.includes(forbidden), false, `IPC 不得暴露 ${forbidden}: ${key} -> ${channel}`);
    }
  }
});
