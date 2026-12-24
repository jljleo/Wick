import type { DictationHotkey, VoiceHotkey, RecordedVoiceHotkey } from '../voice/voice-contract.ts';
import type { DesktopPermissionState } from '../desktop/desktop-contract.ts';
import type { PermissionSetupStep } from './contract.ts';

export type PermissionStepKind = 'accessibility' | 'screenRecording' | 'microphone' | 'model';
export type PermissionReadinessInput = {
  voiceHotkey: VoiceHotkey;
  dictationHotkey?: DictationHotkey;
  recordedVoiceHotkey?: RecordedVoiceHotkey;
  desktopControlEnabled: boolean;
  autoContextEnabled: boolean;
  accessibility: DesktopPermissionState;
  tapActive?: boolean;
  screenRecording: DesktopPermissionState;
  microphone: DesktopPermissionState;
  screenCaptureFailed?: boolean;
  microphoneCaptureFailed?: boolean;
  screenRestartRequired?: boolean;
  modelConfigured?: boolean;
};
export type PermissionStep = PermissionSetupStep;

export const needs = (value: DesktopPermissionState) => value === 'denied' || value === 'restricted' || value === 'not-determined';
const modifierHotkeys = new Set<VoiceHotkey>(['RightOption', 'LeftOption', 'Fn']);

export function requiresAccessibility(input: Pick<PermissionReadinessInput, 'voiceHotkey' | 'recordedVoiceHotkey' | 'desktopControlEnabled'>): boolean {
  return input.desktopControlEnabled || modifierHotkeys.has(input.voiceHotkey)
    || (input.voiceHotkey === 'Custom' && Boolean(input.recordedVoiceHotkey?.modifier));
}

export function getPermissionSteps(input: PermissionReadinessInput): PermissionStep[] {
  const steps: PermissionStep[] = [];
  const dictationEnabled = input.desktopControlEnabled && input.dictationHotkey && input.dictationHotkey !== 'disabled';
  const voiceNeedsAccessibility = dictationEnabled || modifierHotkeys.has(input.voiceHotkey)
    || (input.voiceHotkey === 'Custom' && Boolean(input.recordedVoiceHotkey?.modifier));
  const accessibilityNeeded = (requiresAccessibility(input) && needs(input.accessibility))
    || (voiceNeedsAccessibility && input.tapActive === false);
  if (accessibilityNeeded) {
    const both = voiceNeedsAccessibility && input.desktopControlEnabled;
    steps.push({
      kind: 'accessibility',
      title: both ? '我需要开启辅助功能权限' : input.desktopControlEnabled ? '我需要桌面操控权限' : '我需要监听你的语音快捷键',
      description: both
        ? '用于响应你的语音快捷键，并在你批准后操控桌面。'
        : input.desktopControlEnabled
          ? '只在你批准后操作前台应用，可随时按 ⌥Esc 急停。'
          : '只在你触发语音快捷键时响应，不记录其他输入。',
      actionLabel: '开启辅助功能',
    });
  }
  if ((input.autoContextEnabled || input.screenCaptureFailed) && (needs(input.screenRecording) || input.screenRestartRequired)) {
    steps.push({
      kind: 'screenRecording',
      title: input.screenRestartRequired ? '录屏权限已开启' : '我需要看到你的屏幕',
      description: input.screenRestartRequired ? '打开系统开关后，重启 Wick 即可附带当前画面。' : '只有你按下快捷键时，我才会看屏幕。',
      actionLabel: input.screenRestartRequired ? '重启 Wick 生效' : '开启录屏权限',
      restartRequired: input.screenRestartRequired,
    });
  }
  if (((dictationEnabled || input.voiceHotkey !== 'disabled') && needs(input.microphone)) || Boolean(input.microphoneCaptureFailed)) {
    steps.push({
      kind: 'microphone',
      title: '我需要听到你的声音',
      description: '只在你按住说话时录音，原始音频不落盘。',
      actionLabel: '开启麦克风权限',
    });
  }
  if (input.modelConfigured === false) {
    steps.push({
      kind: 'model',
      title: '我需要连接一个模型',
      description: '配置至少一个可用模型并设为默认，才能开始对话和执行任务。',
      actionLabel: '配置模型',
    });
  }
  return steps;
}
