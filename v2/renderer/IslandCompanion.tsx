import { useLayoutEffect, useRef, useState } from 'react';
import type { Conversation } from './conversation.ts';
import { Xiaowai, type XiaowaiMotion } from './Xiaowai.tsx';

export function IslandCompanion({ chat }: { chat: Conversation }) {
  const last = chat.items.at(-1);
  const available = !!chat.state && !chat.readError && !chat.state.blocked;
  const thinking = available && !!chat.state?.running;
  const speaking = !!chat.state?.speech.playback;
  const previous = useRef(available ? last : null);
  const [motion, setMotion] = useState<XiaowaiMotion>('wake');

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = available ? last : null;
    if (!available || thinking) {
      setMotion('wake');
      return;
    }
    const fresh = last && before !== null && (!before || last.seq > before.seq ||
      (last.seq === before.seq && before.status === 'running' && last.status !== 'running'));
    let settle: ReturnType<typeof setTimeout>;
    function reactTo(next: XiaowaiMotion) {
      clearTimeout(settle);
      setMotion(next);
      if (next !== 'wake') settle = setTimeout(() => setMotion('wake'), 1800);
    }
    if (fresh && last.status === 'completed' && last.role === 'assistant') reactTo('complete');
    else if (fresh && last.status === 'stopped') reactTo('stop');
    else reactTo('wake');
    const type = (event: Event) => {
      if (event.target instanceof window.HTMLTextAreaElement) reactTo('listen');
    };
    document.addEventListener('input', type);
    return () => {
      clearTimeout(settle);
      document.removeEventListener('input', type);
    };
  }, [available, last, thinking]);

  useLayoutEffect(() => {
    if (!available || thinking || speaking) return;
    let rest: ReturnType<typeof setTimeout>;
    const activity = () => {
      clearTimeout(rest);
      setMotion(value => value === 'sleep' ? 'wake' : value);
      rest = setTimeout(() => setMotion('sleep'), 45_000);
    };
    activity();
    document.addEventListener('input', activity);
    document.addEventListener('keydown', activity);
    document.addEventListener('pointerdown', activity);
    document.addEventListener('wheel', activity, { passive: true });
    return () => {
      clearTimeout(rest);
      document.removeEventListener('input', activity);
      document.removeEventListener('keydown', activity);
      document.removeEventListener('pointerdown', activity);
      document.removeEventListener('wheel', activity);
    };
  }, [available, last, speaking, thinking]);

  return <Xiaowai motion={thinking ? 'think' : motion} />;
}
