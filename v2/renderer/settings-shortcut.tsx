import { useEffect, useState } from 'react';
import type { SettingsView } from '../core/settings.ts';
import { modifierChord, shortcutLabel, voiceShortcut } from '../core/voice-shortcut.ts';
import { Button } from './ui/basic.tsx';

const singleKeys: Record<string, string> = {
  AltLeft: 'left_option', AltRight: 'right_option', ControlLeft: 'left_control', ControlRight: 'right_control',
  ShiftLeft: 'left_shift', ShiftRight: 'right_shift', MetaLeft: 'left_command', MetaRight: 'right_command', Fn: 'fn',
};

function chord(event: KeyboardEvent, held: Set<string>) {
  const main = /^(?:Key([A-Z])|Digit([0-9])|(Space))$/.exec(event.code);
  if (!main) return '';
  const down = (name: string) => held.has(name + 'Left') || held.has(name + 'Right');
  return [
    (event.ctrlKey || down('Control')) && 'Control', (event.altKey || down('Alt')) && 'Alt',
    (event.shiftKey || down('Shift')) && 'Shift', (event.metaKey || down('Meta')) && 'Command',
    main[1] ?? main[2] ?? main[3],
  ].filter(Boolean).join('+');
}

export function VoiceShortcut({ value, apply }: { value: string; apply(view: SettingsView): void }) {
  const [recording, record] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(value: string, id?: string) {
    setSaving(true);
    setError('');
    try {
      const result = await window.settings.run({ type: 'voice-key', value, id });
      if (id && result.kind === 'error' && result.error === 'stale') return;
      if (result.kind === 'ready') apply(result);
      else if (result.kind === 'error' && result.error === 'busy') setError('快捷键已被占用，请换一个。');
      else setError('快捷键保存失败，请重试。');
    } catch { setError('快捷键保存失败，请重试。'); }
    finally { setSaving(false); }
  }

  useEffect(() => {
    if (!recording) return;
    const id = recording;
    const held = new Set<string>();
    let candidate = '';
    let main = false;
    let phase: 'listening' | 'released' | 'cancelled' = 'listening';
    const cancel = () => record(current => current === id ? undefined : current);
    const ready = window.settings.run({ type: 'voice-key-recording', active: true, id })
      .then(result => result.kind === 'recording', () => false);
    void ready.then(ok => {
      if (phase === 'cancelled' || ok) return;
      setError('无法录入快捷键，请重试。');
      cancel();
    });

    function key(event: KeyboardEvent) {
      if (event.code === 'Tab') return cancel();
      event.preventDefault();
      event.stopImmediatePropagation();
      const code = event.code;
      if (code === 'Escape' || event.key === 'Escape') return cancel();
      if (phase !== 'listening') return;
      if (event.type === 'keydown') {
        if (event.repeat || held.has(code)) return;
        held.add(code);
        if (Object.hasOwn(singleKeys, code)) {
          candidate = main ? '' : held.size === 1 ? singleKeys[code]! : modifierChord([...held].map(k => singleKeys[k]!));
        } else {
          candidate = main || held.has('Fn') || event.isComposing ? '' : chord(event, held);
          main = true;
        }
        return;
      }
      if (!held.delete(code)) return;
      // macOS may omit the main keyup while Command is down.
      if (code.startsWith('Meta') && !event.metaKey) {
        for (const key of held) if (!Object.hasOwn(singleKeys, key)) held.delete(key);
      }
      if (held.size) return;
      phase = 'released';
      const parsed = voiceShortcut.safeParse(candidate);
      if (!parsed.success) {
        setError('不支持此快捷键。可按一个或多个修饰键，也可搭配字母、数字或空格。');
        return cancel();
      }
      void ready.then(async ok => {
        if (!ok || phase === 'cancelled') return;
        await save(parsed.data, id);
        cancel();
      });
    }

    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      phase = 'cancelled';
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', cancel);
      void window.settings.run({ type: 'voice-key-recording', active: false, id }).catch(() => {});
    };
  }, [recording]);

  return <div className="row voice-shortcut">
    <div className="grow">语音快捷键
      {recording && <small role="status">按下快捷键，松开保存。Esc 取消。</small>}
      {error && <small role="alert" className="danger">{error}</small>}
    </div>
    {value !== 'left_option' && <Button className="link" aria-label="恢复默认快捷键" disabled={saving || !!recording}
      onClick={() => void save('left_option')}>恢复默认</Button>}
    <Button className="plain" aria-label="语音快捷键" aria-pressed={!!recording}
      aria-description={recording ? '按下快捷键，松开保存。Esc 取消。' : shortcutLabel(value)}
      onBlur={() => record(undefined)} onClick={event => {
        if (saving) return;
        event.currentTarget.focus();
        setError('');
        record(recording ? undefined : crypto.randomUUID());
      }}>{recording ? '请按键…' : shortcutLabel(value)}</Button>
  </div>;
}
