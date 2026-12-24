import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPermissionSteps, requiresAccessibility } from '../src/electron/permission-readiness.ts';

const base = {
  voiceHotkey: 'Alt+Shift+V' as const,
  desktopControlEnabled: false,
  autoContextEnabled: false,
  accessibility: 'denied' as const,
  screenRecording: 'granted' as const,
  microphone: 'granted' as const,
};

test('组合键与关闭态不要求辅助功能', () => {
  assert.equal(requiresAccessibility(base), false);
  assert.equal(requiresAccessibility({ ...base, voiceHotkey: 'CommandOrControl+Shift+V' }), false);
  assert.equal(requiresAccessibility({ ...base, voiceHotkey: 'disabled' }), false);
  assert.equal(
    requiresAccessibility({
      ...base,
      voiceHotkey: 'Custom',
      recordedVoiceHotkey: { accelerator: 'CommandOrControl+Shift+K', label: '⌘⇧K' },
    }),
    false,
  );
});

test('左右 Option、Fn、自定义单修饰键和桌面操控要求辅助功能', () => {
  for (const voiceHotkey of ['LeftOption', 'RightOption', 'Fn'] as const) {
    assert.equal(requiresAccessibility({ ...base, voiceHotkey }), true);
  }
  assert.equal(
    requiresAccessibility({
      ...base,
      voiceHotkey: 'Custom',
      recordedVoiceHotkey: { accelerator: 'Control', label: '左 Control', keyCode: 59, modifier: 'control' },
    }),
    true,
  );
  assert.equal(requiresAccessibility({ ...base, desktopControlEnabled: true }), true);
});

test('按实际能力生成辅助功能通用文案（不暴露具体按键名）', () => {
  assert.deepEqual(getPermissionSteps({ ...base, voiceHotkey: 'LeftOption' }), [{
    kind: 'accessibility',
    title: '我需要监听你的语音快捷键',
    description: '只在你触发语音快捷键时响应，不记录其他输入。',
    actionLabel: '开启辅助功能',
  }]);

  assert.deepEqual(getPermissionSteps({ ...base, desktopControlEnabled: true }), [{
    kind: 'accessibility',
    title: '我需要桌面操控权限',
    description: '只在你批准后操作前台应用，可随时按 ⌥Esc 急停。',
    actionLabel: '开启辅助功能',
  }]);

  assert.deepEqual(
    getPermissionSteps({
      ...base,
      voiceHotkey: 'Custom',
      recordedVoiceHotkey: { accelerator: 'Control', label: '左 Control', keyCode: 59, modifier: 'control' },
      desktopControlEnabled: true,
    }),
    [{
      kind: 'accessibility',
      title: '我需要开启辅助功能权限',
      description: '用于响应你的语音快捷键，并在你批准后操控桌面。',
      actionLabel: '开启辅助功能',
    }],
  );
});

test('三步排序、tapActive 失效触发、录屏重启态与 JIT 强制唤出', () => {
  const allThree = getPermissionSteps({
    ...base,
    voiceHotkey: 'RightOption',
    autoContextEnabled: true,
    accessibility: 'denied',
    screenRecording: 'denied',
    microphone: 'not-determined',
  });
  assert.deepEqual(allThree.map(step => step.kind), ['accessibility', 'screenRecording', 'microphone']);

  // 权限位为 granted 但 CGEventTap 未激活时，仅单修饰键语音热键需要引导恢复。
  assert.equal(
    getPermissionSteps({ ...base, voiceHotkey: 'LeftOption', accessibility: 'granted', tapActive: false })[0]?.kind,
    'accessibility',
  );
  // 组合键或关闭语音热键 + 开启桌面操控且辅助功能已授权时，helper tapActive=false 是正常状态，绝不死循环弹窗。
  assert.equal(
    getPermissionSteps({ ...base, voiceHotkey: 'Alt+Shift+V', desktopControlEnabled: true, accessibility: 'granted', tapActive: false }).length,
    0,
  );
  assert.equal(
    getPermissionSteps({ ...base, voiceHotkey: 'disabled', desktopControlEnabled: true, accessibility: 'granted', tapActive: false }).length,
    0,
  );

  // 录屏待重启态即使当前进程 preflight 仍缓存 denied 或已变 granted，也切为重启按钮。
  const restartDenied = getPermissionSteps({
    ...base,
    autoContextEnabled: true,
    screenRecording: 'denied',
    screenRestartRequired: true,
  });
  assert.equal(restartDenied[0]?.actionLabel, '重启 Wick 生效');
  assert.equal(restartDenied[0]?.restartRequired, true);

  // 未开启自动看屏但手动看屏失败时 JIT 唤出录屏步骤。
  assert.equal(
    getPermissionSteps({ ...base, autoContextEnabled: false, screenRecording: 'denied', screenCaptureFailed: true })[0]?.kind,
    'screenRecording',
  );

  // 语音热键已关闭但手动点麦克风失败时 JIT 唤出麦克风步骤。
  assert.equal(
    getPermissionSteps({ ...base, voiceHotkey: 'disabled', microphone: 'denied', microphoneCaptureFailed: true })[0]?.kind,
    'microphone',
  );

  // 未配置模型作为最后一步并入同一套就绪门禁；权限全部通过时单独呈现配置模型卡。
  const allFour = getPermissionSteps({
    ...base,
    voiceHotkey: 'RightOption',
    autoContextEnabled: true,
    accessibility: 'denied',
    screenRecording: 'denied',
    microphone: 'not-determined',
    modelConfigured: false,
  });
  assert.deepEqual(allFour.map(step => step.kind), ['accessibility', 'screenRecording', 'microphone', 'model']);
  assert.deepEqual(
    getPermissionSteps({ ...base, accessibility: 'granted', modelConfigured: false }),
    [{
      kind: 'model',
      title: '我需要连接一个模型',
      description: '配置至少一个可用模型并设为默认，才能开始对话和执行任务。',
      actionLabel: '配置模型',
    }],
  );
  assert.deepEqual(getPermissionSteps({ ...base, accessibility: 'granted', modelConfigured: true }), []);
});

test('unknown 权限不误弹引导（兼容非 macOS 与 helper 降级态）', () => {
  assert.equal(
    getPermissionSteps({
      ...base,
      voiceHotkey: 'RightOption',
      autoContextEnabled: true,
      accessibility: 'unknown',
      screenRecording: 'unknown',
      microphone: 'unknown',
    }).length,
    0,
  );
});

test('只有听写键启用时也检查监听与麦克风，关闭桌面操控后不要求听写权限', () => {
  const settings = { ...base, voiceHotkey: 'disabled' as const, dictationHotkey: 'RightOption' as const,
    desktopControlEnabled: true, tapActive: false, accessibility: 'granted' as const, microphone: 'denied' as const };
  assert.deepEqual(getPermissionSteps(settings).map(step => step.kind), ['accessibility', 'microphone']);
  assert.deepEqual(getPermissionSteps({ ...settings, desktopControlEnabled: false }), []);
});
