import type { compactState } from './home.tsx';
import { Xiaowai } from './Xiaowai.tsx';

export function CompactStatus({ notice }: { notice: NonNullable<ReturnType<typeof compactState>> }) {
  const { marker, text, short } = notice;
  if (!short) {
    return <span id="island-status" role="status" data-marker={marker}>{text}</span>;
  }
  return <span id="island-status" role="status" data-marker={marker} data-companion aria-label={text}>
    <Xiaowai motion={marker === 'thinking' ? 'think' : 'listen'} />
    <span aria-hidden="true">{short}</span>
  </span>;
}
