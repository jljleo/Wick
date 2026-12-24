import { memo } from 'react';

type Phase = 'idle' | 'running' | 'listening' | 'thinking' | 'speaking' | 'waiting';

const bands = Array.from({ length: 17 }, (_, i) => i / 8 - 1);

// 方向 A 原型的银环截面。静息下只有几何形状，不订阅鼠标或动画帧。
export const WickMark = memo(function WickMark({
  mood = 'idle', reduceMotion = false, level = 0,
}: { mood?: Phase; reduceMotion?: boolean; level?: number }) {
  const listening = mood === 'listening';
  const thinking = mood === 'thinking';
  const speaking = mood === 'speaking';
  const animated = !reduceMotion && (listening || thinking || speaking);
  return (
    <svg
      className="wick-mark" data-testid="wick-mark" data-phase={mood} data-motion={animated ? 'on' : 'off'}
      viewBox="-27 -22 54 44" fill="none" aria-hidden="true"
    >
      <g strokeWidth={1.08} transform={listening && animated && level > 0
        ? `scale(${1 + level * 0.12}) rotate(${level * 12})` : undefined}>
        {bands.map(u => {
          const shine = 0.54 + 0.25 * Math.cos(3.8 * u) + 0.16 * u;
          const angle = thinking ? -31 + u * 44 : u * (listening ? 42 : speaking ? 22 : 34);
          return (
            <ellipse
              key={u}
              rx={listening ? 17.4 - 1.75 * u : speaking ? 22.2 - 1.7 * u : 20.25 - 2.72 * u}
              ry={listening ? 13.6 + 2.6 * u : thinking ? 9.1 + Math.cos(u * 3) : (speaking ? 8.1 : 10.46) + 2.46 * u}
              transform={`rotate(${angle})`}
              stroke={`color-mix(in srgb, var(--silver-glint) ${Math.round(shine * 100)}%, var(--silver-core))`}
              opacity={0.70 + 0.23 * shine}
            />
          );
        })}
      </g>
    </svg>
  );
});
