import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC_EVENTS, IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import type { IpcActionDependencies, IpcInvokeMeta, RegisterIpcAction } from '../src/electron/ipc-actions.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import {
  companionDeliveryAckInputSchema, companionOfferCollapseInputSchema, setCompanionFocusTaskInputSchema,
} from '../src/electron/window-topology.ts';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { WickApi } from '../src/electron/contract.ts';

// Keep an explicit list so a removed or renamed WickApi method fails here, not only at compile time.
const API_METHODS = [
  'getWorkspace', 'getHome', 'sendHomeMessage', 'reassignContinuedTask', 'getTask', 'createTask', 'renameTask', 'archiveTask', 'sendTaskMessage',
  'getTaskSubmission', 'reviewBrowserOutcome', 'pauseTask', 'cancelTask', 'exitTask', 'deleteTask',
  'openMaterial', 'listMaterials', 'materialPanel',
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
  'relaunchApp',
  'listScreenWindows', 'captureScreen', 'stageImageAttachment', 'adoptStagedImages', 'discardStagedImage',
  'stageFileContext', 'adoptFileContext', 'discardFileContext', 'pickLocalFiles',
  'getLocalCapabilitiesState', 'addFolderGrant', 'revokeFolderGrant', 'restoreFileBackup', 'revealLocalPath', 'setCommandsEnabled',
  'getSkills', 'addSkillDir', 'revokeSkillDir', 'toggleSkill', 'refreshSkills',
  'getDesktopPermissions', 'openAccessibilitySettings', 'stopDesktopControl',
  'getVoiceState', 'setVoiceSettings', 'startVoiceCapture', 'stopVoiceCapture', 'cancelVoiceCapture',
  'stopVoicePlayback', 'downloadVoiceModel', 'cancelVoiceModelDownload', 'deleteVoiceModel',
  'requestVoicePermission', 'openVoicePermissionSettings',
  'cognitionInspect', 'cognitionApplyAction', 'cognitionUpdateSettings', 'cognitionTriggerDream',
  'externalSessionsAck', 'externalSessionsRespondApproval', 'externalSessionsList', 'externalSessionsContinue', 'externalSessionsRetry', 'externalSessionsOpenNative', 'externalSessionsSetFollow',
  'externalAgentsGetState', 'externalAgentsUpdateSettings',
  'proactivityState', 'proactivityUpdateSettings', 'proactivityCancelCommitment', 'proactivityRespondOffer',
  'proactivityConsumeOffer', 'proactivityCreateMute', 'proactivityRevokeMute',
  'mcpList', 'mcpUpsert', 'mcpImportJson', 'mcpDelete', 'mcpTest', 'mcpTrustEnable', 'mcpSetEnabled', 'mcpSetToolEnabled',
] as const satisfies ReadonlyArray<Exclude<keyof WickApi, 'onCompanionEvent' | 'onVoiceState' | 'onVoiceTranscriptDraft' | 'onProactivityChanged' | 'getPathForFile'>>;

test('IPC_MANIFEST 与 WickApi 精确双射，channel 全局唯一且不含危险动作', () => {
  assert.equal(API_METHODS.length, 126);
  assert.deepEqual(new Set(API_METHODS), new Set(Object.keys(IPC_MANIFEST)), '方法集合不得遗漏或多余');
  const channels = Object.values(IPC_MANIFEST).map(entry => entry.channel);
  assert.equal(channels.length, 126);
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

test('D2 Contract：preload 仅暴露 window.wick 与 --wick-* 参数且不残留旧别名', async () => {
  const preloadSource = await readFile(resolve('src/electron/preload.ts'), 'utf8');
  const legacyPrefix = 'goallead';
  assert.match(preloadSource, /exposeInMainWorld\(\s*['"]wick['"]/);
  assert.doesNotMatch(preloadSource, new RegExp(`exposeInMainWorld\\(\\s*['"]${legacyPrefix}['"]`));
  assert.match(preloadSource, /--wick-csp-nonce=/);
  assert.doesNotMatch(preloadSource, new RegExp(`--${legacyPrefix}-csp-nonce=`));
  assert.match(preloadSource, /--wick-initial-theme=/);
  assert.doesNotMatch(preloadSource, new RegExp(`--${legacyPrefix}-initial-theme=`));
  const viteEnv = await readFile(resolve('src/renderer/vite-env.d.ts'), 'utf8');
  assert.match(viteEnv, /\bwick:\s*WickApi/);
  assert.doesNotMatch(viteEnv, new RegExp(`\\b${legacyPrefix}:`));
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

test('Home 发送与介入均可绑定浏览器标签，后台 Task 拒绝 target', async () => {
  const operations = new Map<string, (input: unknown, meta: IpcInvokeMeta) => unknown>();
  const schemas = new Map<string, { safeParse: (input: unknown) => { success: boolean; data?: unknown } }>();
  const homeCalls: Array<Record<string, unknown>> = [];
  const interventionCalls: Array<Record<string, unknown>> = [];
  const register: RegisterIpcAction = ((method: string, schema: unknown, operation: unknown) => {
    schemas.set(method, schema as { safeParse: (input: unknown) => { success: boolean; data?: unknown } });
    operations.set(method, operation as (input: unknown, meta: IpcInvokeMeta) => unknown);
  }) as RegisterIpcAction;
  const tree = {
    browsers: [{
      browserId: 'chrome-1',
      browserName: 'Chrome',
      tabs: [{ tabId: 8, title: '示例页', url: 'https://example.com/' }],
    }],
  };
  registerIpcActions(register, {
    browserBridge: { getTree: () => tree },
    companion: { broadcastSync() {} },
    home: {
      sendHomeMessage: async (input: Record<string, unknown>) => {
        const resolved = typeof input.target === 'function' ? (input.target as () => unknown)() : input.target;
        homeCalls.push({ ...input, resolved });
        return { detail: { home: { id: 'home-1' }, runs: [], messages: [], events: [], taskRefs: [], messageCursor: 0 } };
      },
    },
    lead: {
      getTask: (taskId: string) => ({ task: { id: taskId, home: taskId === 'home-1' } }),
      sendTaskMessage: () => { throw new Error('must not reach lead.sendTaskMessage when target is supplied'); },
      interveneTask: (input: Record<string, unknown>) => {
        const resolved = typeof input.target === 'function' ? (input.target as () => unknown)() : input.target;
        interventionCalls.push({ ...input, resolved });
        return { runId: 'run-1' };
      },
    },
  } as unknown as IpcActionDependencies);

  const meta: IpcInvokeMeta = { senderIsMain: true };
  // 1. sendHomeMessage schema accepts optional target and rejects extra keys.
  assert.equal(schemas.get('sendHomeMessage')!.safeParse({
    text: '看看这个标签页', target: { browserId: 'chrome-1', tabId: 8 },
  }).success, true);
  assert.equal(schemas.get('sendHomeMessage')!.safeParse({
    text: '多余字段', target: { browserId: 'chrome-1', tabId: 8, extra: true },
  }).success, false);

  await operations.get('sendHomeMessage')!({
    text: '看看这个标签页', target: { browserId: 'chrome-1', tabId: 8 },
  }, meta);
  assert.equal(homeCalls.length, 1);
  assert.deepEqual(homeCalls[0]?.resolved, {
    browserId: 'chrome-1', browserName: 'Chrome', tabId: 8, title: '示例页', url: 'https://example.com/',
  });

  // 2. Missing/closed tab returns 404.
  await assert.rejects(
    async () => operations.get('sendHomeMessage')!({
      text: '看看已关闭标签页', target: { browserId: 'chrome-1', tabId: 999 },
    }, meta),
    (error: unknown) => Boolean(error && typeof error === 'object' && 'status' in error && (error as { status: number }).status === 404),
  );

  // 3. A paused Home may resume with the same validated foreground target.
  await operations.get('interveneTask')!({
    taskId: 'home-1', text: '继续处理这个标签页', requestId: '22222222-2222-4222-8222-222222222222',
    target: { browserId: 'chrome-1', tabId: 8 },
  }, meta);
  assert.equal(interventionCalls.length, 1);
  assert.deepEqual(interventionCalls[0]?.resolved, {
    browserId: 'chrome-1', browserName: 'Chrome', tabId: 8, title: '示例页', url: 'https://example.com/',
  });

  // 4. Background Task send/intervene rejects foreground browser target with 403.
  const taskId = '11111111-1111-4111-8111-111111111111';
  const requestId = '22222222-2222-4222-8222-222222222222';
  await assert.rejects(
    async () => operations.get('sendTaskMessage')!({
      taskId, text: '后台绑定标签', requestId, target: { browserId: 'chrome-1', tabId: 8 },
    }, meta),
    (error: unknown) => Boolean(error && typeof error === 'object' && 'status' in error && (error as { status: number }).status === 403),
  );
  await assert.rejects(
    async () => operations.get('interveneTask')!({
      taskId, text: '后台介入绑定标签', requestId, target: { browserId: 'chrome-1', tabId: 8 },
    }, meta),
    (error: unknown) => Boolean(error && typeof error === 'object' && 'status' in error && (error as { status: number }).status === 403),
  );
});
