import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { cognitionSettingsSchema, type CognitionSettingsPatch } from '../src/core/cognition-settings.ts';
import type { CognitionActionCommand } from '../src/core/cognition-contract.ts';
import { IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type { IpcActionDependencies, RegisterIpcAction } from '../src/electron/ipc-actions.ts';

test('3 条个人偏好 IPC 拒绝旧的整理、关注和非全局命令', async () => {
  assert.deepEqual(IPC_MANIFEST.cognitionInspect, { channel: 'cognition:inspect', packArgs: 'none' });
  assert.deepEqual(IPC_MANIFEST.cognitionApplyAction,
    { channel: 'cognition:apply-action', packArgs: 'single', syncScope: 'workspace' });
  assert.deepEqual(IPC_MANIFEST.cognitionUpdateSettings,
    { channel: 'cognition:update-settings', packArgs: 'single' });
  assert.equal('cognitionTriggerDream' in IPC_MANIFEST, false);

  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const registerAction = (<T,>(method: string, schema: { parse(value: unknown): T },
    operation: (input: T, meta: { senderIsMain: boolean }) => unknown) => {
    handlers.set(method, async (input: unknown) => operation(schema.parse(input), { senderIsMain: true }));
  }) as unknown as RegisterIpcAction;
  let settings = cognitionSettingsSchema.parse({ version: 1 });
  const snapshot = { preferences: [] };
  const applied: unknown[] = [];
  registerIpcActions(registerAction, {
    lead: {}, companion: { broadcastSync: () => {} }, store: {}, agentRuntime: {}, browserBridge: {},
    cognition: {
      inspect: () => ({ snapshot, settings }),
      apply: (command: CognitionActionCommand) => {
        applied.push(command);
        return { ok: true, itemId: '11111111-1111-4111-8111-111111111111', version: 1, snapshot };
      },
      updateSettings: async (patch: CognitionSettingsPatch) => {
        settings = cognitionSettingsSchema.parse({ ...settings, ...patch });
        return settings;
      },
    },
    openExternal: async () => {}, revealBrowserExtension: async () => {}, reportRendererEvent: () => {},
  } as unknown as IpcActionDependencies);
  for (const method of ['cognitionInspect', 'cognitionApplyAction', 'cognitionUpdateSettings']) assert.equal(handlers.has(method), true, method);

  assert.deepEqual(await handlers.get('cognitionInspect')?.(undefined), { snapshot, settings });
  await handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global', content: '先给结论' });
  assert.equal((applied[0] as { action: string }).action, 'remember');
  await assert.rejects(
    handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global', unknownKey: true }),
    error => error instanceof z.ZodError,
  );
  await assert.rejects(
    handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global' }),
    error => error instanceof z.ZodError,
  );
  assert.deepEqual(await handlers.get('cognitionUpdateSettings')!({ enabled: false }),
    { version: 1, enabled: false });
  for (const patch of [{ unknownKey: true }, { dreamerEnabled: true }]) {
    await assert.rejects(handlers.get('cognitionUpdateSettings')!(patch), z.ZodError);
  }
  for (const command of [
    { action: 'track_attention', summary: '旧关注' },
    { action: 'remember', scope: 'scene', content: '旧场景' },
  ]) {
    await assert.rejects(handlers.get('cognitionApplyAction')!(command), z.ZodError);
  }
  assert.equal(applied.length, 1);
  assert.equal(handlers.has('cognitionTriggerDream'), false);
});
