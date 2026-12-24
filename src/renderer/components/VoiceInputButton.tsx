import { Soundwave, Stop, VolumeHigh } from 'reicon-react';
import type { BrowserTarget, VoiceTarget } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { useAppStore } from '../store/app-store.ts';
import { Button } from './ui/button.tsx';

/** Voice transcripts never replace what the user already typed. */
export function appendVoiceTranscript(current: string, transcript: string): string {
  const incoming = transcript.trim();
  if (!incoming) return current;
  return current.trim() ? `${current.trimEnd()} ${incoming}` : incoming;
}

export interface VoiceInputButtonProps {
  target: VoiceTarget;
  browserTarget?: BrowserTarget;
  stagedImageIds?: string[];
  disabled?: boolean;
  className?: string;
}

export function VoiceInputButton({
  target,
  browserTarget,
  stagedImageIds,
  disabled = false,
  className,
}: VoiceInputButtonProps) {
  const voiceState = useAppStore(state => state.voiceState);
  const showLabel = target.kind !== 'codex_answer';
  const phase = voiceState?.phase ?? 'idle';
  const speaking = phase === 'speaking';
  const transcribing = phase === 'transcribing';
  const listening = phase === 'starting' || phase === 'listening';
  const label = voiceState?.dictation
    ? (voiceState.dictation.uninsertedText ? '请先在灵动岛复制或关闭上次听写' : '正在听写')
    : speaking ? '停止播报' : transcribing ? '正在转写' : listening ? '停止并识别' : '语音输入';

  const report = (error: unknown) => useAppStore.getState().reportError('voice', error);

  const activate = () => {
    if (speaking) {
      void getDesktopApi().stopVoicePlayback().catch(report);
      return;
    }
    if (listening) {
      void getDesktopApi().stopVoiceCapture().catch(report);
      return;
    }
    if (transcribing) return;
    void getDesktopApi().startVoiceCapture({
      target,
      triggerMode: 'hands_free',
      ...(browserTarget ? { browserTarget } : {}),
      ...(stagedImageIds?.length ? { stagedImageIds } : {}),
    }).catch(report);
  };

  return (
    <Button
      type="button"
      variant={speaking || listening || showLabel ? 'secondary' : 'ghost'}
      size={showLabel ? 'sm' : 'icon-sm'}
      className={className}
      data-voice-trigger="true"
      aria-label={label}
      title={label}
      aria-pressed={speaking || listening}
      disabled={disabled || transcribing || Boolean(voiceState?.dictation)}
      onClick={activate}
    >
      {speaking ? (
        <VolumeHigh size={14} aria-hidden="true" />
      ) : transcribing ? (
        <Stop size={12} aria-hidden="true" />
      ) : listening ? (
        <Stop size={12} aria-hidden="true" />
      ) : (
        <Soundwave size={16} aria-hidden="true" />
      )}
      {showLabel && <span className="truncate">{voiceState?.dictation?.uninsertedText ? '待处理听写' : label}</span>}
    </Button>
  );
}
