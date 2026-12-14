import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC_EVENTS, IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import type { IpcActionDependencies, IpcInvokeMeta, RegisterIpcAction } from '../src/electron/ipc-actions.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import {
  companionDeliveryAckInputSchema, companionOfferCollapseInputSchema, setCompanionFocusTaskInputSchema,
} from '../src/electron/window-topology.ts';
import type { GoalLeadApi } from '../src/electron/contract.ts';

// Keep an explicit list so a removed or renamed GoalLeadApi method fails here, not only at compile time.
const API_METHODS = [
  'getWorkspace', 'getHome', 'sendHomeMessage', 'reassignContinuedTask', 'getTask', 'createTask', 'renameTask', 'archiveTask', 'sendTaskMessage',
  'getTaskSubmission', 'reviewBrowserOutcome', 'pauseTask', 'cancelTask', 'exitTask', 'deleteTask',
  'interveneTask', 'respondToTaskRequest', 'respondToTaskPlan', 'respondToTaskApproval', 'getTaskScreenshot', 'getUsage',
  'reportRendererEvent', 'getAgentState', 'selectModel', 'selectTaskModel', 'refreshProviders', 'connectProvider',
  'replyProviderAuth', 'cancelProviderAuth', 'dismissProviderAuth', 'disconnectProvider', 'openProviderAuth',
  'testProviderConnection', 'revealAppDirectory', 'getBrowserTree', 'getBrowserBridgeInfo',
  'respondBrowserPairing', 'revokeBrowserPairing', 'revealBrowserExtension', 'restartBrowserBridge', 'focusBrowserTab',
  'openBrowserTab', 'getCompanionState', 'setCompanionStealth',
  'setCompanionMousePassthrough', 'setCompanionHover', 'setCompanionSurface',
  'setCompanionHotkey', 'setCompanionDraftDirty',
  'ackCompanionDelivery', 'setCompanionFocusTask', 'collapseCompanionOffer',
  'setAppPreferences', 'openMainWindow', 'acknowledgeCompanionHandoff', 'openExternalUrl',
  'getScreenSettings', 'setScreenSettings', 'getScreenPermission', 'openScreenPermissionSettings',
  'listScreenWindows', 'captureScreen', 'stageImageAttachment', 'adoptStagedImages', 'discardStagedImage',
  'stageFileContext', 'adoptFileContext', 'discardFileContext', 'pickLocalFiles',
  'getLocalCapabilitiesState', 'addFolderGrant', 'revokeFolderGrant', 'restoreFileBackup', 'revealLocalPath', 'setCommandsEnabled',
  'getSkills', 'addSkillDir', 'revokeSkillDir', 'toggleSkill', 'refreshSkills',
  'getDesktopPermissions', 'openAccessibilitySettings', 'stopDesktopControl',
  'getVoiceState', 'setVoiceSettings', 'startVoiceCapture', 'stopVoiceCapture', 'cancelVoiceCapture',
  'stopVoicePlayback', 'downloadVoiceModel', 'cancelVoiceModelDownload', 'deleteVoiceModel',
  'requestVoicePermission', 'openVoicePermissionSettings',
  'cognitionInspect', 'cognitionApplyAction', 'cognitionUpdateSettings', 'cognitionTriggerDream',
  'proactivityState', 'proactivityUpdateSettings', 'proactivityCancelCommitment', 'proactivityRespondOffer',
  'proactivityConsumeOffer', 'proactivityCreateMute', 'proactivityRevokeMute',
  'mcpList', 'mcpUpsert', 'mcpImportJson', 'mcpDelete', 'mcpTest', 'mcpTrustEnable', 'mcpSetEnabled', 'mcpSetToolEnabled',
] as const satisfies ReadonlyArray<Exclude<keyof GoalLeadApi, 'onCompanionEvent' | 'onVoiceState' | 'onVoiceTranscriptDraft' | 'onProactivityChanged' | 'getPathForFile'>>;

test('IPC_MANIFEST 与 GoalLeadApi 精确双射，channel 全局唯一且不含危险动作', () => {
  assert.equal(API_METHODS.length, 113);
  assert.deepEqual(new Set(API_METHODS), new Set(Object.keys(IPC_MANIFEST)), '方法集合不得遗漏或多余');
  const channels = Object.values(IPC_MANIFEST).map(entry => entry.channel);
  assert.equal(channels.length, 113);
  assert.equal(new Set(channels).size, channels.length, '不同动作不得共享同一 channel');
  assert.deepEqual(IPC_EVENTS, {
    companionEvent: 'window:companion-event',
    voiceState: 'voice:state',
    voiceTranscriptDraft: 'voice:transcript-draft',
    proactivityChanged: 'proactivity:changed',
  });
  for (const eventChannel of Object.values(IPC_EVENTS)) {
    assert.equal((channels as string[]).includes(eventChannel), false, `推送事件不得与 invoke 通道复用: ${eventChannel}`);
  }
  for (const [method, entry] of Object.entries(IPC_MANIFEST)) {
    const combined = `${method} ${entry.channel}`.toLowerCase();
    for (const forbidden of ['cdp', 'debugger', 'close', 'remove']) {
      assert.equal(combined.includes(forbidden), false, `IPC 不得暴露 ${forbidden}: ${method} -> ${entry.channel}`);
    }
  }
});

test('registerIpcActions 覆盖 IPC_MANIFEST 全部通道，包含外漏的桌面动作', () => {
  const registered: string[] = [];
  const register: RegisterIpcAction = ((method: string) => { registered.push(method); }) as RegisterIpcAction;
  registerIpcActions(register, {} as IpcActionDependencies);
  assert.deepEqual(registered.sort(), Object.keys(IPC_MANIFEST).sort());
  for (const method of ['revealBrowserExtension', 'restartBrowserBridge']) {
    assert.ok(registered.includes(method), `${method} 必须经由统一注册与 Zod 校验`);
  }
});

test('companion per-item read channels are strict and delegate item by item', async () => {
  const calls: Array<{ method: string; input: unknown }> = [];
  const operations = new Map<string, (input: unknown, meta: IpcInvokeMeta) => unknown>();
  const components = {
    ackDelivery(taskId: string) { calls.push({ method: 'ackDelivery', input: taskId }); return { surface: 'offer' }; },
    setFocusedTask(taskId: string | null) { calls.push({ method: 'setFocusedTask', input: taskId }); },
    collapseOffer(offerId: string) { calls.push({ method: 'collapseOffer', input: offerId }); return { surface: 'live_tasks' }; },
    broadcastSync() {},
  };
  const register: RegisterIpcAction = ((method: string, schema: unknown, operation: unknown) => {
    operations.set(method, operation as (input: unknown, meta: IpcInvokeMeta) => unknown);
    assert.ok(schema, `${method} must have a strict input schema`);
  }) as RegisterIpcAction;
  registerIpcActions(register, { companion: components } as unknown as IpcActionDependencies);

  const meta: IpcInvokeMeta = { senderIsMain: false };
  const taskId = '11111111-1111-4111-8111-111111111111';
  const offerId = '99999999-9999-4999-8999-999999999999';
  assert.deepEqual(await operations.get('ackCompanionDelivery')!({ taskId }, meta), { surface: 'offer' });
  assert.equal(await operations.get('setCompanionFocusTask')!({ taskId: null }, meta), undefined);
  assert.deepEqual(await operations.get('collapseCompanionOffer')!({ offerId }, meta), { surface: 'live_tasks' });
  assert.deepEqual(calls, [
    { method: 'ackDelivery', input: taskId },
    { method: 'setFocusedTask', input: null },
    { method: 'collapseOffer', input: offerId },
  ]);

  // The wrapper must not accept extra keys or non-UUID identifiers on any of the three channels.
  assert.equal(companionDeliveryAckInputSchema.safeParse({ taskId, extra: true }).success, false);
  assert.equal(companionDeliveryAckInputSchema.safeParse({ taskId: 'not-uuid' }).success, false);
  assert.equal(setCompanionFocusTaskInputSchema.safeParse({ taskId: 'not-uuid' }).success, false);
  assert.equal(setCompanionFocusTaskInputSchema.safeParse({ taskId: null }).success, true);
  assert.equal(companionOfferCollapseInputSchema.safeParse({ offerId: 'not-uuid' }).success, false);
  assert.equal(companionOfferCollapseInputSchema.safeParse({ offerId, extra: true }).success, false);
});
