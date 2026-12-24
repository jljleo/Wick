import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { SettingsSection } from '../../src/electron/contract.ts';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => {
  unsubscribe?.();
  uninstall?.();
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge, initial: SettingsSection) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => {
    unsubscribe = await useAppStore.getState().bootstrap();
  });
  function Wrapper() {
    const [section, setSection] = useState<SettingsSection>(initial);
    return <SettingsView section={section} onSelectSection={setSection} />;
  }
  render(<Wrapper />);
}

function setModel(fake: FakeWickBridge, id: 'stt-sensevoice-int8' | 'tts-kokoro-zh-en-int8', patch: Record<string, unknown>) {
  act(() => {
    fake.voiceState.models[id] = { ...fake.voiceState.models[id], ...patch } as never;
  });
}

test('导航到语音交互，展示权限状态并可请求授权与打开系统设置', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.permissions = { microphone: 'not-determined', speechRecognition: 'granted' };
  await mount(fake, 'general');

  await userEvent.click(screen.getByRole('button', { name: '语音交互' }));
  expect(screen.getByRole('heading', { name: '语音交互' })).toBeInTheDocument();
  expect(screen.getByText('未询问')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '请求麦克风授权' }));
  await waitFor(() => expect(fake.recordCalls('requestVoicePermission')).toHaveLength(1));
  await waitFor(() => expect(screen.queryByText('未询问')).not.toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: '前往麦克风设置' }));
  await userEvent.click(screen.getByRole('button', { name: '前往语音识别设置' }));
  expect(fake.recordCalls('openVoicePermissionSettings')).toEqual([
    [{ kind: 'microphone' }],
    [{ kind: 'speechRecognition' }],
  ]);

  await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  await waitFor(() => expect(fake.recordCalls('getVoiceState').length).toBeGreaterThan(1));
});

test('麦克风已授权但 Apple 语音识别被拒时提示本地模型可绕过并可一键下载', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.permissions = { microphone: 'granted', speechRecognition: 'denied' };
  await mount(fake, 'voice');

  expect(screen.getByText(/完全绕过/)).toBeInTheDocument();
  expect(screen.getAllByText(/SenseVoice-small int8/).length).toBeGreaterThan(0);

  await userEvent.click(screen.getByRole('button', { name: '下载本地模型' }));
  await waitFor(() => expect(fake.recordCalls('downloadVoiceModel')).toEqual([[{ modelId: 'stt-sensevoice-int8' }]]));
  await waitFor(() => expect(screen.getByText(/50%/)).toBeInTheDocument());
  expect(screen.getByText('下载中')).toBeInTheDocument();
});

test('模型下载显示实时进度，可取消、错误后重试，删除需二次确认', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'voice');

  expect(screen.getAllByRole('button', { name: '下载模型' })).toHaveLength(2);
  await userEvent.click(screen.getAllByRole('button', { name: '下载模型' })[0]!);
  await waitFor(() => expect(fake.recordCalls('downloadVoiceModel')).toEqual([[{ modelId: 'stt-sensevoice-int8' }]]));
  await waitFor(() => expect(screen.getByText(/50%/)).toBeInTheDocument());
  expect(screen.getByText(/0 MB \/ 约 156 MB/)).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: '本地语音识别包下载进度' })).toHaveAttribute('aria-valuenow', '50');

  await userEvent.click(screen.getByRole('button', { name: '取消下载' }));
  await waitFor(() => expect(fake.recordCalls('cancelVoiceModelDownload')).toEqual([[{ modelId: 'stt-sensevoice-int8' }]]));

  setModel(fake, 'stt-sensevoice-int8', { status: 'error', error: '镜像连接超时，请重试。', progress: 0.2 });
  await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  await waitFor(() => expect(screen.getByText('镜像连接超时，请重试。')).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: '重试下载' }));
  await waitFor(() => expect(fake.recordCalls('downloadVoiceModel')).toHaveLength(2));

  setModel(fake, 'stt-sensevoice-int8', {
    installed: true, status: 'installed', progress: 1, sizeBytes: 243_269_632, bytesDownloaded: 243_269_632, error: null,
  });
  await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  await userEvent.click(await screen.findByRole('button', { name: '删除模型' }));
  expect(await screen.findByText('删除本地语音识别包？')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByText('删除本地语音识别包？')).not.toBeInTheDocument());
  expect(fake.recordCalls('deleteVoiceModel')).toHaveLength(0);

  await userEvent.click(screen.getByRole('button', { name: '删除模型' }));
  await userEvent.click(await screen.findByRole('button', { name: '删除' }));
  await waitFor(() => expect(fake.recordCalls('deleteVoiceModel')).toEqual([[{ modelId: 'stt-sensevoice-int8' }]]));
});

test('S09-3：VAD 组件缺失时提示补齐，识别包进度合并 vad 并在缺快照时禁用下载', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.permissions = { microphone: 'granted', speechRecognition: 'denied' };
  fake.voiceState.models['stt-sensevoice-int8'] = { ...fake.voiceState.models['stt-sensevoice-int8'], installed: true, status: 'installed', progress: 1 } as never;
  fake.voiceState.models['vad-silero'] = { ...fake.voiceState.models['vad-silero'], installed: false, status: 'not_installed', progress: 0 } as never;
  await mount(fake, 'voice');

  expect(await screen.findByRole('button', { name: '补齐 VAD 组件' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '补齐 VAD 组件' }));
  await waitFor(() => expect(fake.recordCalls('downloadVoiceModel').at(-1)).toEqual([{ modelId: 'stt-sensevoice-int8' }]));

  // vad 在后台单独推进：识别包这一行也要跟着动，否则用户会以为下载卡住。
  await act(async () => {
    fake.voiceState.models['stt-sensevoice-int8'] = { ...fake.voiceState.models['stt-sensevoice-int8'], installed: false, status: 'downloading', progress: 0 } as never;
    fake.voiceState.models['vad-silero'] = { ...fake.voiceState.models['vad-silero'], status: 'downloading', progress: 0.5 } as never;
    await useAppStore.getState().refreshVoice();
  });
  expect(await screen.findByText(/50%/)).toBeInTheDocument();

  await act(async () => {
    fake.voiceState.models['stt-sensevoice-int8'] = {
      ...fake.voiceState.models['stt-sensevoice-int8'],
      status: 'downloading', progress: 4 / 155, bytesDownloaded: 4 * 1024 * 1024, bytesTotal: 155 * 1024 * 1024, sizeBytes: 155 * 1024 * 1024,
    } as never;
    fake.voiceState.models['vad-silero'] = {
      ...fake.voiceState.models['vad-silero'], installed: true, status: 'installed', progress: 1,
    } as never;
    await useAppStore.getState().refreshVoice();
  });
  expect(screen.getByRole('progressbar', { name: '本地语音识别包下载进度' })).toHaveAttribute('aria-valuenow', '3');
  expect(screen.getByText('3% · 4 MB / 155 MB')).toBeInTheDocument();

  // 没有语音快照时不能留一个能点的下载按钮。
  act(() => { useAppStore.setState({ voiceState: null }); });
  for (const button of screen.queryAllByRole('button', { name: /下载模型|补齐 VAD 组件/ })) {
    expect(button).toBeDisabled();
  }
});

test('语音设置先给离线模型与识别行为，权限状态置后，下载源跟随模型列表', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'voice');

  const content = document.querySelector('.settings-content');
  expect(content).not.toBeNull();
  const headings = [...content!.querySelectorAll('h2')].map(item => item.textContent);
  expect(headings).toEqual(['离线语音模型', '识别与播报行为', '权限状态']);

  const pack = screen.getByText('本地语音识别包', { selector: 'span' });
  const mirror = screen.getByLabelText('下载源');
  expect(pack.compareDocumentPosition(mirror) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('识别与播报设置可保存，API 失败时展示错误并可恢复', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'voice');

  await userEvent.click(screen.getByLabelText('下载源'));
  await userEvent.click(await screen.findByRole('option', { name: '国内镜像' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ downloadMirror: 'cn' }));

  await userEvent.click(screen.getByLabelText('识别引擎策略'));
  await userEvent.click(await screen.findByRole('option', { name: '仅本地模型' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ sttEngine: 'local' }));

  await userEvent.click(screen.getByLabelText('语言提示'));
  await userEvent.click(await screen.findByRole('option', { name: '中文优先' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ languageHint: 'zh' }));

  await userEvent.click(screen.getByLabelText('识别后直接发送'));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ autoSendAfterTranscription: false }));

  await userEvent.click(screen.getByLabelText('语音提问后播报回答'));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ ttsEnabled: false }));

  await userEvent.click(screen.getByLabelText('播报引擎策略'));
  await userEvent.click(await screen.findByRole('option', { name: '仅系统原生' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ ttsEngine: 'native' }));

  await userEvent.click(screen.getByRole('button', { name: '1.2x' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ ttsSpeed: 1.2 }));

  fake.setNextCallError('setVoiceSettings', { message: '保存语音设置失败，请重试。' });
  await userEvent.click(screen.getByLabelText('播报引擎策略'));
  await userEvent.click(await screen.findByRole('option', { name: '自动优先本地' }));
  await waitFor(() => expect(screen.getByText('保存语音设置失败，请重试。')).toBeInTheDocument());

  await userEvent.click(screen.getByLabelText('播报引擎策略'));
  await userEvent.click(await screen.findByRole('option', { name: '仅本地模型' }));
  await waitFor(() => expect(screen.queryByText('保存语音设置失败，请重试。')).not.toBeInTheDocument());
});

test('Apple 语音识别被拒且未安装本地模型时，顶栏徽章不得误报语音输入可用', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.permissions.microphone = 'granted';
  fake.voiceState.permissions.speechRecognition = 'denied';
  fake.voiceState.models['stt-sensevoice-int8'].installed = false;
  await mount(fake, 'voice');
  expect(screen.queryByText('语音输入可用')).not.toBeInTheDocument();
  expect(screen.getByText('待配置识别引擎')).toBeInTheDocument();
});

test('自定义语音快捷键录制器支持组合键与单修饰键，拒绝裸键并用 Esc 取消', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.settings.voiceHotkey = 'Custom';
  await mount(fake, 'hotkey-companion');

  const recordBtn = screen.getByRole('button', { name: '录入实际按键' });
  await userEvent.click(recordBtn);
  expect(screen.getByRole('button', { name: '请按下要使用的按键' })).toBeInTheDocument();

  // Esc 取消录制，不绑定全局 Escape。
  fireEvent.keyDown(recordBtn, { key: 'Escape', code: 'Escape' });
  expect(screen.getByRole('button', { name: '录入实际按键' })).toBeInTheDocument();
  expect(fake.recordCalls('setVoiceSettings')).toHaveLength(0);

  // 裸按普通字符键不得绑定为全局热键。
  await userEvent.click(recordBtn);
  fireEvent.keyDown(recordBtn, { key: 'a', code: 'KeyA' });
  expect(fake.recordCalls('setVoiceSettings')).toHaveLength(0);
  expect(screen.getByRole('button', { name: '请按下要使用的按键' })).toBeInTheDocument();

  // 先按修饰键再按字符键，必须成功录成组合键，而不是在按下修饰键瞬间提前结束。
  fireEvent.keyDown(recordBtn, { key: 'Control', code: 'ControlLeft', location: 1, ctrlKey: true });
  expect(fake.recordCalls('setVoiceSettings')).toHaveLength(0);
  fireEvent.keyDown(recordBtn, { key: 'k', code: 'KeyK', ctrlKey: true });
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({
    voiceHotkey: 'Custom',
    recordedVoiceHotkey: { accelerator: 'Control+K' },
  }));

  // 单独按下并松开左 Control，在 keyup 时录成单修饰键。
  await userEvent.click(screen.getByRole('button', { name: /Control|⌃/ }));
  const activeBtn = screen.getByRole('button', { name: '请按下要使用的按键' });
  fireEvent.keyDown(activeBtn, { key: 'Control', code: 'ControlLeft', location: 1, ctrlKey: true });
  fireEvent.keyUp(activeBtn, { key: 'Control', code: 'ControlLeft', location: 1, ctrlKey: false });
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({
    voiceHotkey: 'Custom',
    recordedVoiceHotkey: { accelerator: 'Control', keyCode: 59, modifier: 'control' },
  }));
});

test('语音交互与灵动岛双向交叉链接，语音快捷键保存并提示冲突', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'hotkey-companion');

  expect(screen.getByText('文字指令快捷键')).toBeInTheDocument();
  for (const label of ['文字指令快捷键', '语音快捷键']) {
    expect(screen.getByLabelText(label).className).toContain('w-[220px] shrink-0');
  }
  await userEvent.click(screen.getByRole('button', { name: '前往语音交互设置' }));
  expect(screen.getByRole('heading', { name: '语音交互' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '配置语音快捷键' }));
  expect(screen.getByRole('heading', { name: '灵动岛与快捷键' })).toBeInTheDocument();

  await userEvent.click(screen.getByLabelText('语音快捷键'));
  expect(await screen.findByRole('option', { name: '右 ⌥（推荐，按住说话）' })).toBeInTheDocument();
  await userEvent.click(await screen.findByRole('option', { name: '关闭' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ voiceHotkey: 'disabled' }));

  fake.setNextCallError('setVoiceSettings', { code: 'VOICE_HOTKEY_CONFLICT', message: '语音快捷键已被其他应用占用。' });
  await userEvent.click(screen.getByLabelText('语音快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: 'Fn' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('语音快捷键已被其他应用占用。'));

  await userEvent.click(screen.getByLabelText('语音快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '⌥ ⇧ V' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({ voiceHotkey: 'Alt+Shift+V' });
});

test('听写快捷键与整理偏好保留原有对话键', async () => {
  const fake = new FakeWickBridge();
  fake.voiceState.settings.voiceHotkey = 'LeftOption';
  await mount(fake, 'hotkey-companion');
  await userEvent.click(screen.getByLabelText('听写快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '右 ⌥' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({
    voiceHotkey: 'LeftOption', dictationHotkey: 'RightOption',
  }));
  await userEvent.click(screen.getByRole('button', { name: '前往语音交互设置' }));
  await userEvent.click(screen.getByLabelText('听写文字'));
  await userEvent.click(await screen.findByRole('option', { name: '原始转写' }));
  await waitFor(() => expect(fake.recordCalls('setVoiceSettings').at(-1)?.[0]).toMatchObject({
    voiceHotkey: 'LeftOption', dictationHotkey: 'RightOption', dictationMode: 'raw',
  }));
});

test('听写键冲突时保留已保存的配置并反馈原因', async () => {
  const fake = new FakeWickBridge();
  await mount(fake, 'hotkey-companion');
  fake.setNextCallError('setVoiceSettings', { message: '听写快捷键与语音快捷键冲突，请更换其中一个。' });
  await userEvent.click(screen.getByLabelText('听写快捷键'));
  await userEvent.click(await screen.findByRole('option', { name: '右 ⌥' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('听写快捷键与语音快捷键冲突');
  expect(screen.getByLabelText('听写快捷键')).toHaveTextContent('关闭');
});
