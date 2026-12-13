import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NATIVE_DIALOG_PROPERTIES, SYSTEM_SETTINGS_URLS,
  createScreenPermissionProbe, createVoicePermissionProbe, showNativeOpenDialog,
} from '../src/electron/host-permissions.ts';
import type { NativePermissionPort } from '../src/electron/host-permissions.ts';
import type { ScreenPermissionStatus } from '../src/screen/screen-contract.ts';

function permissionPort(overrides: Partial<NativePermissionPort> & { status: ScreenPermissionStatus }) {
  const opened: string[] = [];
  let status = overrides.status;
  let registrations = 0;
  const port: NativePermissionPort = {
    platform: 'darwin',
    getScreenAccessStatus: () => status,
    requestMicrophoneAccess: async () => true,
    triggerScreenRegistration: async () => {
      registrations += 1;
      status = 'granted';
    },
    openExternal: async url => { opened.push(url); },
  };
  return {
    port: { ...port, ...overrides, getScreenAccessStatus: () => status },
    opened,
    registrations: () => registrations,
  };
}

test('屏幕权限探针：granted 直通，denied 触发 TCC 注册后放行，restricted 与持续拒绝 fail-closed', async () => {
  const granted = permissionPort({ status: 'granted' });
  assert.equal(createScreenPermissionProbe(granted.port).getPermissionStatus(), 'granted');
  await createScreenPermissionProbe(granted.port).assertPermission();
  assert.equal(granted.registrations(), 0);

  const recoverable = permissionPort({ status: 'denied' });
  await createScreenPermissionProbe(recoverable.port).assertPermission();
  assert.equal(recoverable.registrations(), 1);

  const restricted = permissionPort({ status: 'restricted' });
  await assert.rejects(createScreenPermissionProbe(restricted.port).assertPermission(),
    error => error instanceof Error && 'status' in error && error.status === 403 && /系统策略限制/.test(error.message));
  assert.equal(restricted.registrations(), 0, 'restricted 不得触发注册流程');

  const denied = permissionPort({ status: 'denied', triggerScreenRegistration: async () => {} });
  await assert.rejects(createScreenPermissionProbe(denied.port).assertPermission(),
    error => error instanceof Error && 'status' in error && error.status === 403 && /录屏与系统录音/.test(error.message));

  const other = permissionPort({ status: 'denied', platform: 'linux' });
  assert.equal(createScreenPermissionProbe(other.port).getPermissionStatus(), 'unknown');
  await createScreenPermissionProbe(other.port).assertPermission();
  assert.equal(other.registrations(), 0);
});

test('系统设置跳转：未授权时先注册再打开对应隐私面板', async () => {
  const screen = permissionPort({ status: 'denied', triggerScreenRegistration: async () => {} });
  await createScreenPermissionProbe(screen.port).openPermissionSettings();
  assert.deepEqual(screen.opened, [SYSTEM_SETTINGS_URLS.screenCapture]);

  const voice = permissionPort({ status: 'granted' });
  await createVoicePermissionProbe(voice.port).openPermissionSettings('microphone');
  await createVoicePermissionProbe(voice.port).openPermissionSettings('speechRecognition');
  assert.deepEqual(voice.opened, [SYSTEM_SETTINGS_URLS.microphone, SYSTEM_SETTINGS_URLS.speechRecognition]);

  const nonMac = permissionPort({ status: 'granted', platform: 'win32' });
  assert.equal(await createVoicePermissionProbe(nonMac.port).requestMicrophonePermission(), 'granted');
  await createVoicePermissionProbe(nonMac.port).openPermissionSettings('microphone');
  assert.deepEqual(nonMac.opened, []);
});

test('麦克风权限探针按系统应答映射 granted/denied', async () => {
  assert.equal(await createVoicePermissionProbe(permissionPort({ status: 'granted' }).port).requestMicrophonePermission(), 'granted');
  assert.equal(await createVoicePermissionProbe(permissionPort({
    status: 'granted', requestMicrophoneAccess: async () => false,
  }).port).requestMicrophonePermission(), 'denied');
});

test('原生选取门禁：只接受三种选择模式并把取消收敛为空列表', async () => {
  const calls: unknown[] = [];
  const selected = await showNativeOpenDialog({
    showOpenDialog: async options => {
      calls.push(options);
      return { canceled: false, filePaths: ['/Users/me/Documents/project'] };
    },
  }, { title: '  选择文件夹  ', properties: ['openDirectory'] });
  assert.deepEqual(selected, ['/Users/me/Documents/project']);
  assert.deepEqual(calls, [{ title: '选择文件夹', properties: ['openDirectory'] }]);

  const canceled = await showNativeOpenDialog({
    showOpenDialog: async () => ({ canceled: true, filePaths: ['/tmp/ignored'] }),
  }, { properties: [...NATIVE_DIALOG_PROPERTIES] });
  assert.deepEqual(canceled, []);

  await assert.rejects(showNativeOpenDialog({
    showOpenDialog: async () => ({ canceled: false, filePaths: [] }),
  }, { properties: [] }), /至少需要一种模式/);
  await assert.rejects(showNativeOpenDialog({
    showOpenDialog: async () => ({ canceled: false, filePaths: [] }),
  }, { properties: ['recursive' as never] }), /不支持的目录选择参数/);
});
