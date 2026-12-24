import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test } from 'vitest';
import type { PermissionSetupSnapshot } from '../../src/electron/contract.ts';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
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

async function mountPermissionSurface(
  fake: FakeWickBridge,
  snapshot: PermissionSetupSnapshot,
  form: 'notch' | 'pill' = 'notch',
) {
  fake.companionState.surface = 'permission_setup';
  fake.companionState.permissionSetup = snapshot;
  fake.companionState.displayGeometry = form === 'notch'
    ? { form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 720, canvasHeight: 560 }
    : { form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560 };
  uninstall = fake.installAsWindowGlobal();
  await act(async () => {
    unsubscribe = await useAppStore.getState().bootstrap();
  });
  return render(<CompanionRoot />);
}

describe('IslandPermissionSetup', () => {
  test('刘海屏渲染凹耳、分步进度与辅助功能跳转，支持稍后设置和 Esc 收起', async () => {
    const fake = new FakeWickBridge();
    const { container } = await mountPermissionSurface(fake, {
      steps: [{
        kind: 'accessibility',
        title: '我需要监听你的语音快捷键',
        description: '只在你触发语音快捷键时响应，不记录其他输入。',
        actionLabel: '开启辅助功能',
      }],
      totalSteps: 3,
      completedCount: 1,
    }, 'notch');

    const shell = screen.getByTestId('island-shell');
    expect(shell).toHaveClass('island-form-notch', 'island-surface-permission_setup', 'has-ears');
    expect(screen.getAllByTestId('island-ear')).toHaveLength(2);

    const progress = screen.getByRole('progressbar', { name: '共 3 步，已完成 1 步' });
    expect(progress.querySelectorAll('i.done')).toHaveLength(1);
    expect(progress.querySelectorAll('i.current')).toHaveLength(1);
    expect(container.querySelectorAll('.island-permission-progress i[aria-hidden="true"]')).toHaveLength(3);

    await userEvent.click(screen.getByRole('button', { name: '开启辅助功能' }));
    expect(fake.recordCalls('openAccessibilitySettings')).toHaveLength(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(fake.recordCalls('setCompanionSurface')).toEqual([[{ action: 'collapse' }]]);

    // 重新展示后点击「稍后设置」同样收起，且原地停留在岛区不会误触发 hover，移出后再悬停才会重新请求。
    fake.companionState.surface = 'permission_setup';
    await act(async () => {
      fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
    });
    await userEvent.click(screen.getByRole('button', { name: '稍后设置' }));
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(2);

    fake.companionState.surface = 'idle';
    fake.companionState.permissionSetup = undefined;
    await act(async () => {
      fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
    });
    const idleTrigger = screen.getByRole('button', { name: 'Wick 灵动岛' });
    fireEvent.pointerMove(idleTrigger);
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(fake.recordCalls('setCompanionHover')).toHaveLength(0);

    fireEvent.pointerLeave(screen.getByTestId('island-shell').parentElement!);
    fireEvent.pointerMove(idleTrigger);
    await waitFor(() => expect(fake.recordCalls('setCompanionHover')).toEqual([[{ hovering: true }]]));
  });

  test('无刘海屏（pill）展示等待态与录屏重启闭环', async () => {
    const fake = new FakeWickBridge();
    await mountPermissionSurface(fake, {
      steps: [{
        kind: 'accessibility',
        title: '我需要监听你的语音快捷键',
        description: '只在你触发语音快捷键时响应，不记录其他输入。',
        actionLabel: '开启辅助功能',
      }],
      totalSteps: 2,
      completedCount: 0,
      waitingKind: 'accessibility',
    }, 'pill');

    const shell = screen.getByTestId('island-shell');
    expect(shell).toHaveClass('island-form-pill', 'island-surface-permission_setup');
    expect(screen.queryAllByTestId('island-ear')).toHaveLength(0);
    expect(screen.getByRole('button', { name: '等待开启「辅助功能」…' })).toHaveClass('is-waiting');
    expect(screen.getByText('打开系统开关后自动继续')).toBeInTheDocument();
    await waitFor(
      () => expect(screen.getByText('若开关已开启仍未生效，可在列表中先点「-」移除再重新添加 Wick')).toBeInTheDocument(),
      { timeout: 5500 },
    );

    fake.companionState.permissionSetup = {
      steps: [{
        kind: 'screenRecording',
        title: '录屏权限已开启',
        description: '打开系统开关后，重启 Wick 即可附带当前画面。',
        actionLabel: '重启 Wick 生效',
        restartRequired: true,
      }],
      totalSteps: 2,
      completedCount: 1,
    };
    await act(async () => {
      fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
    });

    await userEvent.click(screen.getByRole('button', { name: '重启 Wick 生效' }));
    expect(fake.recordCalls('relaunchApp')).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: '重新打开系统设置' }));
    expect(fake.recordCalls('openScreenPermissionSettings')).toHaveLength(1);
  });

  test('麦克风按 not-determined / denied 区分系统弹窗与设置页，并展示 completedFlash 完成态', async () => {
    const fake = new FakeWickBridge();
    fake.voiceState.permissions = { microphone: 'not-determined', speechRecognition: 'unknown' };
    await mountPermissionSurface(fake, {
      steps: [{
        kind: 'microphone',
        title: '我需要听到你的声音',
        description: '只在你按住说话时录音，原始音频不落盘。',
        actionLabel: '开启麦克风权限',
      }],
      totalSteps: 1,
      completedCount: 0,
    }, 'notch');

    await userEvent.click(screen.getByRole('button', { name: '开启麦克风权限' }));
    await waitFor(() => expect(fake.recordCalls('requestVoicePermission')).toHaveLength(1));
    expect(fake.recordCalls('openVoicePermissionSettings')).toHaveLength(0);

    fake.voiceState.permissions = { microphone: 'denied', speechRecognition: 'unknown' };
    await userEvent.click(screen.getByRole('button', { name: '开启麦克风权限' }));
    await waitFor(() => expect(fake.recordCalls('openVoicePermissionSettings')).toEqual([[{ kind: 'microphone' }]]));

    fake.companionState.permissionSetup = {
      steps: [],
      totalSteps: 2,
      completedCount: 2,
      completedFlash: true,
    };
    await act(async () => {
      fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
    });

    expect(screen.getByRole('status', { name: '权限设置已完成' })).toHaveTextContent('全部准备好了');
    expect(screen.getByRole('progressbar', { name: '共 2 步，已全部完成' }).querySelectorAll('i.done')).toHaveLength(2);
  });

  test('未配置模型步骤点击「配置模型」直达模型设置页并立即收起灵动岛', async () => {
    const fake = new FakeWickBridge();
    await mountPermissionSurface(fake, {
      steps: [{
        kind: 'model',
        title: '我需要连接一个模型',
        description: '配置至少一个可用模型并设为默认，才能开始对话和执行任务。',
        actionLabel: '配置模型',
      }],
      totalSteps: 1,
      completedCount: 0,
    }, 'notch');

    expect(screen.getByRole('heading', { name: '我需要连接一个模型' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '配置模型' }));
    expect(fake.recordCalls('openMainWindow')).toEqual([[{ view: 'settings', settingsSection: 'model-usage' }]]);
    expect(fake.recordCalls('setCompanionSurface')).toEqual([[{ action: 'collapse' }]]);
  });
});
