import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC_CHANNELS } from '../src/electron/ipc-channels.ts';

test('IPC channel catalog：保持 30 个公开动作的 wire 值不变', () => {
  const expected = {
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
  };
  const channels = Object.values(IPC_CHANNELS);

  assert.deepEqual(IPC_CHANNELS, expected);
  assert.equal(channels.length, 30);
  assert.equal(new Set(channels).size, channels.length, '不同动作不得共享同一 channel');
});
