const labels = { listening: '正在聆听', thinking: '正在思考', answering: '正在回答' };

export type CompactNotice = { marker: string | undefined; text: string } & (
  | { status?: 'listening' | 'thinking' }
  | { status: 'answering'; playing: boolean }
);

export function ListeningWave() {
  return <svg className="listening-wave" viewBox="0 0 25 20" width="25" height="20" fill="currentColor" aria-hidden="true">
    {[6, 13, 18, 12, 7].map((height, i) =>
      <rect key={i} x={2.75 + i * 4.3} y={10 - height / 2} width="2.3" height={height} rx="1.15" />)}
  </svg>;
}

export function CompactStatus({ notice, preview }: { notice: CompactNotice; preview?: string }) {
  const { marker, text, status } = notice;
  const motion = status === 'answering' && !notice.playing ? undefined : status;
  return <span id="island-status" role="status" data-marker={marker} data-status={status ?? (preview ? 'captured' : undefined)}
    data-motion={motion} aria-label={preview ? preview + '，' + text : text}>
    {preview ? <span className="input-preview" aria-hidden="true">{preview}</span>
      : status && <span aria-hidden="true">{labels[status]}</span>}
    {motion === 'listening' ? <ListeningWave /> : motion && <svg viewBox="0 0 25 20" width="25" height="20" fill="currentColor" aria-hidden="true">
      {motion === 'thinking' && [5.4, 12.5, 19.6].map(x => <circle key={x} cx={x} cy="10" r="1.95" />)}
      {motion === 'answering' && <g fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
        <path d="M5 7q2.8 3 0 6" />
        <path d="M10 4.5q5.4 5.5 0 11" />
        <path d="M15 2q8 8 0 16" />
      </g>}
    </svg>}
  </span>;
}
