import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { IslandVoiceListening } from '../../src/renderer/companion/IslandVoiceListening.tsx';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import type { VoiceTranscriptDraftEvent } from '../../src/electron/contract.ts';
import type { VoiceStateSnapshot } from '../../src/voice/voice-contract.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  cleanup();
  unsubscribe?.();
  uninstall?.();
  unsubscribe = undefined;
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function boot(fake: FakeWickBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
}

async function setVoice(fake: FakeWickBridge, patch: Partial<VoiceStateSnapshot>) {
  await act(async () => {
    (fake as unknown as { patchVoiceState(next: Partial<VoiceStateSnapshot>): void }).patchVoiceState(patch);
  });
}

let draftSeq = 0;
async function emitDraft(fake: FakeWickBridge, draft: Omit<VoiceTranscriptDraftEvent, 'draftId'>) {
  await act(async () => { fake.emitVoiceDraft({ draftId: `draft-${++draftSeq}`, ...draft }); });
}

function configure(fake: FakeWickBridge) {
  fake.setAgentState({
    available: true,
    settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 },
  });
}

async function mountCompanion(fake: FakeWickBridge) {
  if (fake.companionState.surface === 'idle') {
    fake.companionState.surface = 'input';
    fake.companionState.drawerOpen = true;
  }
  await boot(fake);
  render(<CompanionRoot />);
}

async function mountWorkbench(fake: FakeWickBridge, initial: string | null = null) {
  await boot(fake);
  function Wrapper() {
    const [selected, setSelected] = useState(initial);
    return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={() => {}} />;
  }
  render(<Wrapper />);
}

function barHeights(): string[] {
  return Array.from(screen.getByTestId('island-voice-meter').children)
    .map(bar => (bar as HTMLElement).style.height);
}

describe('island voice listening surface', () => {
  test('notch form keeps the hardware safe zone centred between symmetric wings', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, { phase: 'listening', partialTranscript: '明天下午三点' });
    render(<IslandVoiceListening form="notch" reduceMotion={false} />);

    const grid = screen.getByLabelText('聆听中');
    const zone = screen.getByTestId('island-notch-safe-zone');
    expect(zone.style.width).toBe('var(--island-notch-width)');
    expect(zone.style.pointerEvents).toBe('none');
    expect(zone).not.toHaveAttribute('hidden');
    expect(grid.children[0]).toHaveClass('island-reserved-left');
    expect(grid.children[1]).toBe(zone);
    expect(grid.children[2]).toHaveClass('island-reserved-right');
    expect(screen.getByText('聆听中…')).toBeInTheDocument();
    expect(screen.getByText('明天下午三点')).toBeInTheDocument();
    expect(screen.getByTitle('明天下午三点')).toBeInTheDocument();
    expect(screen.getByTestId('island-voice-meter')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止并识别' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消语音' })).toBeInTheDocument();
  });

  test('pill form hides the safe zone and keeps the compact bar', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, { phase: 'starting' });
    render(<IslandVoiceListening form="pill" reduceMotion={false} />);

    expect(screen.getByTestId('island-notch-safe-zone')).toHaveAttribute('hidden');
    expect(screen.getByText('聆听中…')).toBeInTheDocument();
    expect(screen.getByText('说完即可松开')).toBeInTheDocument();
  });

  test('waveform bars follow audioLevel and freeze when reduced motion or transcribing', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, { phase: 'listening', audioLevel: 0.9 });
    render(<IslandVoiceListening form="notch" reduceMotion={false} />);
    const loud = barHeights();
    expect(loud).toHaveLength(5);

    await setVoice(fake, { audioLevel: 0.1 });
    const quiet = barHeights();
    expect(quiet).not.toEqual(loud);
    expect(parseInt(quiet[2]!, 10)).toBeLessThan(parseInt(loud[2]!, 10));

    await setVoice(fake, { audioLevel: 0.9, phase: 'transcribing' });
    const transcribing = barHeights();
    await setVoice(fake, { audioLevel: 0.2 });
    expect(barHeights()).toEqual(transcribing);

    cleanup();
    await setVoice(fake, { phase: 'listening', audioLevel: 0.9 });
    render(<IslandVoiceListening form="notch" reduceMotion />);
    const staticLoud = barHeights();
    await setVoice(fake, { audioLevel: 0.1 });
    expect(barHeights()).toEqual(staticLoud);
  });

  test('reply preparation and playback remain visible and cancellable on the island', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, { phase: 'replying' });
    render(<CompanionRoot />);

    expect(screen.getByText('正在准备回复…')).toBeInTheDocument();
    const island = document.querySelector('.island-surface-voice_listening');
    expect(island).not.toBeNull();
    await userEvent.click(within(island as HTMLElement).getByRole('button', { name: '停止播报' }));
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);

    await setVoice(fake, { phase: 'speaking' });
    expect(screen.getByText('正在播报')).toBeInTheDocument();
    expect(within(document.querySelector('.island-surface-voice_listening') as HTMLElement)
      .getByRole('button', { name: '停止播报' })).toBeInTheDocument();
  });

  test('submit and cancel wings call the capture controls and Esc cancels immediately', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, { phase: 'listening' });
    render(<IslandVoiceListening form="notch" reduceMotion />);

    await userEvent.click(screen.getByRole('button', { name: '停止并识别' }));
    expect(fake.recordCalls('stopVoiceCapture')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '停止并识别' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: '取消语音' }));
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);

    await setVoice(fake, { phase: 'listening' });
    const blocked = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    blocked.preventDefault();
    window.dispatchEvent(blocked);
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(2);
  });

  test('error banner routes each guidance action to its exact destination', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await setVoice(fake, {
      phase: 'error',
      error: { code: 'permission_denied', message: '麦克风权限被拒绝', action: 'open_mic_settings' },
    });
    render(<IslandVoiceListening form="notch" reduceMotion />);

    expect(screen.getByRole('alert')).toHaveTextContent('麦克风权限被拒绝');
    expect(screen.queryByRole('button', { name: '停止并识别' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('island-voice-meter')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消语音' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '打开麦克风设置' }));
    expect(fake.recordCalls('openVoicePermissionSettings').at(-1)).toEqual([{ kind: 'microphone' }]);
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);

    await setVoice(fake, {
      phase: 'error',
      error: { code: 'speech_unavailable', message: '语音识别不可用', action: 'open_speech_settings' },
    });
    await userEvent.click(screen.getByRole('button', { name: '打开语音识别设置' }));
    expect(fake.recordCalls('openVoicePermissionSettings').at(-1)).toEqual([{ kind: 'speechRecognition' }]);
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(2);

    await setVoice(fake, {
      phase: 'error',
      error: { code: 'not_configured', message: '请先完成语音设置', action: 'open_voice_settings' },
    });
    await userEvent.click(screen.getByRole('button', { name: '打开语音设置' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'settings', settingsSection: 'voice' }]);
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(3);
  });
});

describe('voice entrypoints outside the island wings', () => {
  test('S09-3：语音启动失败会把错误抛给宿主，不再静默吞掉', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await boot(fake);
    render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
    fake.startVoiceCapture = () => Promise.reject(Object.assign(new Error('麦克风被系统禁用。'), { code: 'WICK_409' }));

    const mic = await screen.findByRole('button', { name: '语音输入' });
    await userEvent.click(mic);
    await waitFor(() => expect(useAppStore.getState().lastError).toBe('麦克风被系统禁用。'));
    expect(useAppStore.getState().lastErrorScope).toBe('voice');
  });

  test('S09-3：语音错误由灵动岛展示引导且恢复正常后清理遗留的 voice 全局错误', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.companionState.surface = 'voice_listening';
    await boot(fake);
    render(<CompanionRoot />);
    const message = '开发模式无法请求系统语音识别，请下载本地模型或运行打包版';
    await setVoice(fake, {
      phase: 'error',
      error: { code: 'native_speech_requires_packaged_app', message, action: 'open_voice_settings' },
    });

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: '打开语音设置' })).toBeInTheDocument();
    expect(useAppStore.getState().lastError).toBeNull();

    useAppStore.getState().reportError('voice', new Error('历史语音异常'));
    expect(useAppStore.getState().lastErrorScope).toBe('voice');
    await setVoice(fake, { phase: 'idle', error: null });
    expect(useAppStore.getState().lastError).toBeNull();
    expect(useAppStore.getState().lastErrorScope).toBeNull();
  });

  test('pointerdown outside the island shell dismisses voice errors immediately without cancelling active listening', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await boot(fake);
    render(<CompanionRoot />);
    await setVoice(fake, {
      phase: 'error',
      error: {
        code: 'native_speech_requires_packaged_app',
        message: '开发模式无法请求系统语音识别，请下载本地模型或运行打包版',
        action: 'open_voice_settings',
      },
    });
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'voice_listening');

    // 点击岛体内部按钮不得触发外侧关闭，保留「打开语音设置」/「×」自身交互。
    fireEvent.pointerDown(screen.getByRole('button', { name: '打开语音设置' }));
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(0);

    // 点击透明画布（灵动岛之外）必须立即取消错误态并恢复穿透与静息态。
    fireEvent.pointerDown(screen.getByTestId('companion-root'));
    await waitFor(() => expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1));
    expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: true }]);
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'idle'));

    // 正常聆听期间点击透明画布绝不能取消录音。
    await setVoice(fake, { phase: 'listening', error: null });
    fireEvent.pointerDown(screen.getByTestId('companion-root'));
    expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);
  });

  test('hover peek microphone starts a home capture', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.surface = 'hover_peek';
    await boot(fake);
    render(<CompanionRoot />);

    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);
  });

  test('island drawer microphone targets home or the attached task and the Wave 1 notice is gone', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    expect(screen.queryByText('语音交互将在 Wave 2 接入')).not.toBeInTheDocument();
    expect(screen.queryByText('语音播报将在 Wave 2 接入')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);

    await remount(fake);
    const task = fake.seedTask({ title: '语音任务' });
    fake.companionState.commandTaskId = task.id;
    fake.companionState.surface = 'input';
    fake.companionState.drawerOpen = true;
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([
      { target: { kind: 'task', taskId: task.id }, triggerMode: 'hands_free' },
    ]);
  });

  test('island drawer speaker interrupts playback while speaking and toggles ttsEnabled when idle', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    expect(screen.getByRole('button', { name: '语音播报' })).toBeVisible();
    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '对话选项' }));
    const speaker = screen.getByRole('button', { name: '语音播报' });
    expect(speaker).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(speaker);
    expect(fake.recordCalls('setVoiceSettings').at(-1)).toEqual([{ ...fake.voiceState.settings, ttsEnabled: false }]);

    await setVoice(fake, { phase: 'speaking', activeTtsTier: 'local' });
    const interrupt = screen.getByRole('button', { name: '停止播报' });
    await userEvent.click(interrupt);
    expect(fake.recordCalls('stopVoicePlayback')).toHaveLength(1);
  });

  test('island drawer fills matching voice drafts and keeps unrelated destinations untouched', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '别的任务' });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '已有草稿');

    // V11: 首页转写必须把目的地切回首页，绝不沿用之前选中的任务。
    await emitDraft(fake, { text: '首页转写', target: { kind: 'home' }, reason: 'review' });
    expect(input).toHaveValue('首页转写');
    expect(input).toHaveAccessibleName('告诉 Wick 你想做什么');
    expect(useAppStore.getState().voiceDraft).toBeNull();

    await emitDraft(fake, { text: '任务转写', target: { kind: 'task', taskId: task.id }, reason: 'review' });
    expect(input).toHaveValue('已有草稿 任务转写');
    expect(input).toHaveAccessibleName('继续追问：别的任务');
    expect(screen.getByText('已填入语音转写，请核对后发送。')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]);

    await emitDraft(fake, {
      text: '任务转写失败',
      target: { kind: 'task', taskId: task.id },
      reason: 'send_failed',
      error: '语音消息发送失败',
    });
    expect(input).toHaveValue('已有草稿 任务转写 任务转写失败');
    expect(screen.getByText('语音消息发送失败')).toBeInTheDocument();
    await emitDraft(fake, { text: '首页补充', target: { kind: 'home' }, reason: 'review' });
    expect(input).toHaveValue('首页转写 首页补充');
  });
});

describe('workbench voice entrypoints', () => {
  test('home and task composers route capture to their own targets', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake);
    await userEvent.click(await screen.findByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);

    await remount(fake);
    const task = fake.seedTask({ title: '语音工作' });
    await mountWorkbench(fake, task.id);
    await userEvent.click(await screen.findByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([
      { target: { kind: 'task', taskId: task.id }, triggerMode: 'hands_free' },
    ]);
  });

  test('speaking turns the composer microphone into an interrupt control', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake);
    await setVoice(fake, { phase: 'speaking', activeTtsTier: 'local' });

    const interrupt = await screen.findByRole('button', { name: '停止播报' });
    expect(interrupt).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(interrupt);
    expect(fake.recordCalls('stopVoicePlayback')).toHaveLength(1);
  });

  test('composers append review and send_failed drafts without crossing tasks', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '目标工作' });
    const other = fake.seedTask({ title: '无关工作' });
    await mountWorkbench(fake, task.id);
    const input = await screen.findByLabelText('任务消息');
    await userEvent.type(input, '已有内容');

    await emitDraft(fake, { text: '别人家的转写', target: { kind: 'task', taskId: other.id }, reason: 'review' });
    expect(input).toHaveValue('已有内容');
    expect(useAppStore.getState().voiceDraft).not.toBeNull();

    await emitDraft(fake, { text: '任务语音', target: { kind: 'task', taskId: task.id }, reason: 'review' });
    expect(input).toHaveValue('已有内容 任务语音');
    expect(screen.getByText('已填入语音转写，请核对后发送。')).toBeInTheDocument();

    await emitDraft(fake, {
      text: '补发的语音',
      target: { kind: 'task', taskId: task.id },
      reason: 'send_failed',
      error: '语音发送失败',
    });
    expect(input).toHaveValue('已有内容 任务语音 补发的语音');
    expect(screen.getByText('语音发送失败')).toBeInTheDocument();

    await remount(fake);
    await mountWorkbench(fake);
    const home = await screen.findByLabelText('Wick 消息');
    await userEvent.type(home, '首页已有');
    await emitDraft(fake, { text: '首页语音', target: { kind: 'home' }, reason: 'review' });
    expect(home).toHaveValue('首页已有 首页语音');
  });
});

async function remount(fake: FakeWickBridge) {
  cleanup();
  unsubscribe?.();
  unsubscribe = undefined;
  await setVoice(fake, { phase: 'idle', error: null });
}

describe('voice draft delivery', () => {
  test('多个语音草稿按序排队，只消费匹配项且保留其余草稿（V10）', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    const task = fake.seedTask({ title: '目标语音任务' });

    await emitDraft(fake, { text: '首页语音', target: { kind: 'home' }, reason: 'review' });
    await emitDraft(fake, { text: '任务语音', target: { kind: 'task', taskId: task.id }, reason: 'review' });
    expect(useAppStore.getState().voiceDrafts.map(draft => draft.text)).toEqual(['首页语音', '任务语音']);
    expect(useAppStore.getState().voiceDraft?.text).toBe('首页语音');

    const consumed = useAppStore.getState().consumeVoiceDraft(draft => draft.target.kind === 'task');
    expect(consumed?.text).toBe('任务语音');
    expect(useAppStore.getState().voiceDrafts.map(draft => draft.text)).toEqual(['首页语音']);
    expect(useAppStore.getState().voiceDraft?.text).toBe('首页语音');
  });

  test('voice-submitted 事件把图片提交归属写回对应屏幕上下文（V13）', async () => {
    const fake = new FakeWickBridge();
    await boot(fake);
    await act(async () => {
      fake.emitCompanionEvent({
        kind: 'voice-submitted',
        scope: 'companion',
        taskId: 'task-voice',
        runId: 'run-voice',
        imageIds: ['image-1', 'image-2'],
      });
    });
    expect(useAppStore.getState().screenContexts.companion?.submitted).toEqual({
      taskId: 'task-voice',
      runId: 'run-voice',
      imageIds: ['image-1', 'image-2'],
    });
  });
});

test('M3 听写说明原接收者，手动复制未确认内容，不出现提交操作或发给 Wick', async () => {
  const fake = new FakeWickBridge();
  await boot(fake);
  await setVoice(fake, { phase: 'listening', target: null, dictation: { appName: '文稿' } });
  render(<IslandVoiceListening form="pill" reduceMotion={false} />);
  expect(screen.getByText('听写 · 文稿')).toBeVisible();
  expect(screen.queryByRole('button', { name: '停止并识别' })).toBeNull();
  expect(screen.getByRole('button', { name: '取消听写' })).toBeEnabled();
  await setVoice(fake, { phase: 'error', error: { code: 'dictation_unconfirmed', message: '无法确认回填，请检查原编辑框。' },
    dictation: { appName: '文稿', uninsertedText: '请发送邮件' } });
  expect(screen.getByText('请发送邮件')).toBeVisible();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '复制听写内容' }));
  expect(await navigator.clipboard.readText()).toBe('请发送邮件');
  await waitFor(() => expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1));
  expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
  expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
});

test('点击岛外透明区域不丢弃待复制的听写，仍能显式关闭', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  await boot(fake);
  render(<CompanionRoot />);
  await setVoice(fake, { phase: 'error', error: { code: 'dictation_interrupted', message: '未回填' },
    dictation: { appName: '文稿', uninsertedText: '保留我的听写' } });
  await screen.findByText('保留我的听写');
  fireEvent.pointerDown(screen.getByTestId('companion-root'));
  expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);
});
