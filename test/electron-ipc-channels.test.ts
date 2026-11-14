import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC_CHANNELS } from '../src/electron/ipc-channels.ts';

test('IPC channel catalog 只公开任务、用量、诊断和模型认证动作', () => {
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
  };
  const channels = Object.values(IPC_CHANNELS);

  assert.deepEqual(IPC_CHANNELS, expected);
  assert.equal(channels.length, 27);
  assert.equal(new Set(channels).size, channels.length, '不同动作不得共享同一 channel');
});
