import { useEffect, useState } from 'react';
import { ArrowUp, X } from 'reicon-react';
import type { IslandDisplayForm } from '../../electron/island-machine.ts';
import type { VoiceErrorAction, VoicePhase } from '../../voice/voice-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { useAppStore } from '../store/app-store.ts';

const BAR_WEIGHTS = [0.35, 0.62, 1, 0.7, 0.42];
const TITLES: Record<VoicePhase, string> = {
  idle: '语音待命',
  starting: '正在准备麦克风',
  listening: '正在聆听',
  transcribing: '正在转写…',
  speaking: '正在播报',
  error: '语音出错',
};
const GUIDANCE: Record<VoiceErrorAction, string> = {
  open_mic_settings: '打开麦克风设置',
  open_speech_settings: '打开语音识别设置',
  open_voice_settings: '打开语音设置',
};

export interface IslandVoiceListeningProps {
  form: IslandDisplayForm;
  reduceMotion: boolean;
}

export function IslandVoiceListening({ form, reduceMotion }: IslandVoiceListeningProps) {
  const voiceState = useAppStore(state => state.voiceState);
  // 系统级 reduce-motion 与应用设置同等对待，否则关掉动画偏好仍在跑电平条。
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const changed = () => setSystemReduced(media?.matches ?? false);
    media?.addEventListener('change', changed);
    return () => media?.removeEventListener('change', changed);
  }, []);
  const phase = voiceState?.phase ?? 'starting';
  const level = Math.max(0, Math.min(1, voiceState?.audioLevel ?? 0));
  const error = phase === 'error' ? voiceState?.error ?? null : null;
  const staticBars = reduceMotion || systemReduced || phase === 'transcribing' || phase === 'error';
  const meta = phase === 'listening' && voiceState?.partialTranscript
    ? voiceState.partialTranscript
    : phase === 'starting' ? '说完即可松开' : '';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      void getDesktopApi().cancelVoiceCapture().catch(() => {});
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const guide = () => {
    if (!error?.action) return;
    if (error.action === 'open_voice_settings') {
      void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'voice' }).catch(() => {});
    } else {
      void getDesktopApi().openVoicePermissionSettings({
        kind: error.action === 'open_mic_settings' ? 'microphone' : 'speechRecognition',
      }).catch(() => {});
    }
    void getDesktopApi().cancelVoiceCapture().catch(() => {});
  };

  if (error) {
    return (
      <div className="island-voice-error-row" aria-label="语音聆听" aria-live="polite">
        <div className="island-voice-error-main">
          <span className="island-voice-dot" aria-hidden="true" />
          <span role="alert" className="island-wing-title island-voice-error">{error.message}</span>
        </div>
        <div className="island-reserved-right">
          {error.action ? (
            <button type="button" className="island-voice-guide" onClick={guide}>{GUIDANCE[error.action]}</button>
          ) : null}
          <button
            type="button"
            className="island-voice-action"
            aria-label="取消语音"
            title="取消语音"
            onClick={() => void getDesktopApi().cancelVoiceCapture().catch(() => {})}
          >
            <X size={13} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="island-wings-grid" aria-label="语音聆听" aria-live="polite">
      <div className="island-reserved-left">
        <span className="island-voice-dot" aria-hidden="true" />
        <span className="island-voice-meter" data-testid="island-voice-meter" aria-hidden="true">
          {BAR_WEIGHTS.map((weight, index) => (
            <i
              key={index}
              style={{ height: `${Math.round(3 + weight * (staticBars ? 1 : Math.max(0.12, level)) * 13)}px` }}
            />
          ))}
        </span>
        <span className="island-wing-copy">
          <span className="island-wing-title">{TITLES[phase]}</span>
          {meta ? <span className="island-wing-meta">{meta}</span> : null}
        </span>
      </div>
      <div
        data-testid="island-notch-safe-zone"
        className="island-notch-safe-zone"
        aria-hidden="true"
        style={form === 'notch'
          ? { width: 'var(--island-notch-width)', pointerEvents: 'none' }
          : { pointerEvents: 'none' }}
        hidden={form === 'pill'}
      />
      <div className="island-reserved-right">
        <button
          type="button"
          className="island-voice-action"
          aria-label="停止并识别"
          title="停止并识别"
          // 麦克风还没就绪时不能提前收尾，否则会拿到空录音。
          disabled={phase !== 'listening'}
          onClick={() => void getDesktopApi().stopVoiceCapture().catch(() => {})}
        >
          <ArrowUp size={14} strokeWidth={2} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="island-voice-action"
          aria-label="取消语音"
          title="取消语音"
          onClick={() => void getDesktopApi().cancelVoiceCapture().catch(() => {})}
        >
          <X size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
