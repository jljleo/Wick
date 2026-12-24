import { WickMark } from './WickMark.tsx';
import { useEffect, useState } from 'react';
import { ArrowUp, Stop, X } from 'reicon-react';
import type { IslandDisplayForm } from '../../electron/island-machine.ts';
import type { VoiceErrorAction, VoicePhase } from '../../voice/voice-contract.ts';
import { useCopyFeedback } from '../hooks/use-copy-feedback.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { useAppStore } from '../store/app-store.ts';

const BAR_WEIGHTS = [0.35, 0.62, 1, 0.7, 0.42];
const TITLES: Record<VoicePhase, string> = {
  idle: '聆听中…',
  starting: '聆听中…',
  listening: '聆听中…',
  transcribing: '正在转写…',
  replying: '正在准备回复…',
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
  const dictation = voiceState?.dictation;
  const clipboard = useCopyFeedback();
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
  // Keep one stable text slot across prepare, microphone startup, and listening so
  // the wing never jumps from one copy layout to another.
  const meta = phase === 'listening'
    ? voiceState?.partialTranscript || '说完即可松开'
    : phase === 'starting' || phase === 'idle' ? '说完即可松开' : '';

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

  const interrupt = () => {
    if (phase === 'speaking') void getDesktopApi().stopVoicePlayback().catch(() => {});
    else if (phase === 'replying') void getDesktopApi().cancelVoiceCapture().catch(() => {});
    else void getDesktopApi().stopVoiceCapture().catch(() => {});
  };

  if (error && dictation?.uninsertedText) {
    const text = dictation.uninsertedText;
    const copy = async () => {
      if (await clipboard.copy(text) && useAppStore.getState().voiceState?.dictation?.uninsertedText === text) {
        void getDesktopApi().cancelVoiceCapture().catch(() => {});
      }
    };
    return (
      <div className="island-dictation-result">
        <strong>听写 · {dictation.appName}</strong>
        <span role="alert">{clipboard.failed ? '复制失败，请选中文字手动复制' : error.message}</span>
        <p>{text}</p>
        <div className="island-card-actions">
          <button type="button" className="island-button" onClick={() => void getDesktopApi().cancelVoiceCapture().catch(() => {})}>关闭</button>
          <button type="button" className="island-button is-primary" onClick={() => void copy()}>复制听写内容</button>
        </div>
      </div>
    );
  }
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
    <div className="island-wings-grid" aria-label={phase === 'speaking' ? '语音播报中' : phase === 'replying' ? '正在准备回复' : '聆听中'} aria-live="polite">
      <div className="island-reserved-left">
        <WickMark mood={phase === 'speaking' ? 'speaking' : phase === 'replying' || phase === 'transcribing' ? 'thinking' : 'listening'} level={level} reduceMotion={reduceMotion || systemReduced} />
        <span className="island-voice-meter" data-testid="island-voice-meter" aria-hidden="true">
          {BAR_WEIGHTS.map((weight, index) => (
            <i
              key={index}
              style={{ height: `${Math.round(3 + weight * (staticBars ? 1 : Math.max(0.12, level)) * 13)}px` }}
            />
          ))}
        </span>
        <span className="island-wing-copy">
          <span className="island-wing-title">{dictation ? '听写 · ' + dictation.appName : TITLES[phase]}</span>
          {meta ? (
            <span
              className="island-wing-meta island-voice-transcript"
              title={meta}
            >
              {dictation && !voiceState?.partialTranscript ? '松开填入，不会发送' : meta}
            </span>
          ) : null}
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
        {!dictation && <button
          type="button"
          className="island-voice-action"
          aria-label={phase === 'speaking' || phase === 'replying' ? '停止播报' : '停止并识别'}
          title={phase === 'speaking' || phase === 'replying' ? '停止播报' : '停止并识别'}
          // 麦克风还没就绪时不能提前收尾，否则会拿到空录音。
          disabled={phase !== 'listening' && phase !== 'replying' && phase !== 'speaking'}
          onClick={interrupt}
        >
          {phase === 'speaking' || phase === 'replying'
            ? <Stop size={12} strokeWidth={2} aria-hidden="true" />
            : <ArrowUp size={14} strokeWidth={2} aria-hidden="true" />}
        </button>}
        <button
          type="button"
          className="island-voice-action"
          aria-label={dictation ? '取消听写' : '取消语音'}
          title={dictation ? '取消听写' : '取消语音'}
          onClick={() => void getDesktopApi().cancelVoiceCapture().catch(() => {})}
        >
          <X size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
