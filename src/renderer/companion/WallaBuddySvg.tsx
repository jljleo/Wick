import { useEffect, useId, useRef, useState } from 'react';

export type BuddyMood = 'idle' | 'running' | 'waiting' | 'paused' | 'failed';

export function WallaBuddySvg({ mood, reduceMotion }: { mood: BuddyMood; reduceMotion: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const shadowId = useId();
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
  const color = mood === 'failed' ? '#F06E7B' : mood === 'waiting' ? '#F4B44B' : mood === 'paused' ? '#C7923E' : '#E59F36';
  const lit = mood === 'failed' ? 0 : mood === 'running' ? 4 : mood === 'waiting' ? 3 : mood === 'paused' ? 2 : 1;
  const translation = reduceMotion || systemReduced ? 'translate(0 0)' : `translate(${offset.x} ${offset.y})`;
  return (
    <svg ref={svg} className={`walla-buddy-svg mood-${mood}`} viewBox="0 0 72 76" fill="none" aria-hidden="true" data-testid="walla-buddy-svg">
      <defs>
        <radialGradient id={shadowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(0, 0, 0, 0.34)" />
          <stop offset="65%" stopColor="rgba(0, 0, 0, 0.14)" />
          <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
        </radialGradient>
      </defs>
      <ellipse cx="36" cy="67" rx="23" ry="4.5" fill={`url(#${shadowId})`} />
      <rect x="33" y="25" width="6" height="8" rx="2" fill="#7D7364" stroke="#4F473C" strokeWidth="0.9" />
      <rect x="31.5" y="27.5" width="9" height="2.4" rx="1.2" fill="#9E9383" />
      <g transform={mood === 'waiting' ? 'rotate(-7 36 17)' : undefined}>
        <rect x="28" y="13" width="16" height="4" rx="2" fill="#4E463B" />
        {[22.5, 49.5].map((x, index) => (
          <g key={x}>
            <rect x={x - 9.5} y="6" width="19" height="18" rx="6.5" fill="#3B342D" stroke="#241F1A" strokeWidth="1.15" />
            <circle cx={x} cy="15" r="5.4" fill="#141210" />
            <g className="buddy-eye-lid">
              <g transform={translation} data-testid={`buddy-pupil-${index}`}>
                <circle cx={x} cy="15" r="3" fill={color} />
                <circle cx={x + 1.2} cy="13.7" r="1.1" fill="#FFFFFF" />
              </g>
            </g>
          </g>
        ))}
      </g>
      <rect x="13" y="55" width="11" height="7" rx="3.2" fill="#2E2924" stroke="#1E1A16" strokeWidth="1" />
      <rect x="48" y="55" width="11" height="7" rx="3.2" fill="#2E2924" stroke="#1E1A16" strokeWidth="1" />
      <rect x="15" y="32" width="42" height="29" rx="8.5" fill="#E59F36" stroke="#9C5C0A" strokeWidth="1.2" />
      <rect x="19.5" y="36" width="33" height="14" rx="4" fill="#F6F2EA" stroke="#C9B89E" strokeWidth="1" />
      {[0, 1, 2, 3].map(index => (
        <rect className="buddy-energy" key={index} x={22 + index * 7.5} y="39.2" width="5.5" height="7.6" rx="1.2"
          fill={mood === 'failed' ? '#F06E7B' : index < lit ? color : '#D2CAB9'}
          opacity={mood === 'failed' ? (index % 2 === 0 ? 0.92 : 0.35) : mood === 'paused' && index < lit ? 0.85 : 1}
        />
      ))}
      <rect x="24" y="52.6" width="24" height="4.2" rx="2.1" fill="#8E5409" />
      <rect x="26.5" y="53.9" width="19" height="1.6" rx="0.8" fill="#5D3504" />
    </svg>
  );
}
