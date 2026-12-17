import { useEffect, useRef, useState } from 'react';

export type BuddyMood = 'idle' | 'running' | 'waiting' | 'paused' | 'failed';

export function WallaBuddySvg({ mood, reduceMotion }: { mood: BuddyMood; reduceMotion: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const changed = () => setSystemReduced(media?.matches ?? false);
    media?.addEventListener('change', changed);
    return () => media?.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    if (reduceMotion || systemReduced) { setOffset({ x: 0, y: 0 }); return; }
    const move = (event: MouseEvent) => {
      const rect = svg.current?.getBoundingClientRect();
      if (!rect) return;
      const clamp = (value: number) => Math.max(-1.4, Math.min(1.4, value));
      const next = { x: clamp((event.clientX - (rect.left + rect.width / 2)) / 40), y: clamp((event.clientY - (rect.top + rect.height / 2)) / 40) };
      // 隐藏时几何不变，值相同时不 setState，避免每帧空跑一次重渲染。
      setOffset(current => (current.x === next.x && current.y === next.y ? current : next));
    };
    window.addEventListener('mousemove', move);
    return () => window.removeEventListener('mousemove', move);
  }, [reduceMotion, systemReduced]);
  const color = mood === 'failed' ? 'var(--status-red)' : mood === 'waiting' || mood === 'paused'
    ? 'var(--status-amber)' : 'var(--accent-text)';
  const translation = reduceMotion || systemReduced ? 'translate(0 0)' : `translate(${offset.x} ${offset.y})`;
  return (
    <svg ref={svg} className={`walla-buddy-svg mood-${mood}`} viewBox="0 0 72 76" fill="none" aria-hidden="true" data-testid="walla-buddy-svg">
      <path className="buddy-energy" d="M7 32C7 20 16 12 28 12h16c12 0 21 8 21 20v10c0 12-9 20-21 20h-9l-12 7 1-8C14 59 7 52 7 42Z" fill={color} />
      <path d="M16 31c0-5 4-9 9-9h22c5 0 9 4 9 9v8c0 5-4 9-9 9H25c-5 0-9-4-9-9Z" fill="var(--bg-app)" />
      {[27, 45].map((x, index) => (
        <g key={x} transform={translation} data-testid={`buddy-pupil-${index}`}>
          <rect className="buddy-eye-lid" x={x - 3} y={mood === 'paused' ? 34 : 29} width="6" height={mood === 'paused' ? 2 : 12} rx="3" fill={color} />
        </g>
      ))}
    </svg>
  );
}
