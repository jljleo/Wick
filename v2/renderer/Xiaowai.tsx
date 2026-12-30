import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { durations, ease, sample, type XiaowaiMotion } from './xiaowai-motion.ts';

export type { XiaowaiMotion } from './xiaowai-motion.ts';

type Pose = ReturnType<typeof sample>;

const Paint = memo(function Paint({ id }: { id: string }) {
  return <defs>
    <radialGradient id={`${id}-ink`} cx=".31" cy=".12" r=".9">
      <stop stopColor="#515678" />
      <stop offset=".39" stopColor="#2e304d" />
      <stop offset=".79" stopColor="#1b1a32" />
      <stop offset="1" stopColor="#38396c" />
    </radialGradient>
    <linearGradient id={`${id}-edge`} x1=".15" y1="0" x2=".55" y2="1">
      <stop stopColor="#848fc9" />
      <stop offset=".33" stopColor="#3c4063" />
      <stop offset=".64" stopColor="#262947" />
      <stop offset="1" stopColor="#676fd0" />
    </linearGradient>
    <linearGradient id={`${id}-metal`} x2="1" y2=".16">
      <stop stopColor="#7885ed" />
      <stop offset=".14" stopColor="#dfeaff" />
      <stop offset=".32" stopColor="#a5b9ff" />
      <stop offset=".53" stopColor="#f5fcff" />
      <stop offset=".71" stopColor="#cdd8ff" />
      <stop offset=".87" stopColor="#889dff" />
      <stop offset="1" stopColor="#6476e8" />
    </linearGradient>
    <linearGradient id={`${id}-blue`} x2="1" y2=".2">
      <stop stopColor="#3d45c4" />
      <stop offset=".54" stopColor="#7389ff" />
      <stop offset="1" stopColor="#373ec4" />
    </linearGradient>
    <linearGradient id={`${id}-whites`} x2=".17" y2="1">
      <stop stopColor="#eff3ff" />
      <stop offset=".43" stopColor="white" />
      <stop offset="1" stopColor="#cad5ff" />
    </linearGradient>
    <path id={`${id}-spark`} d="M0 -11C1.9 -3 2.8 -2 10 0C2.6 1.6 1.6 3 0 11C-1.8 3 -2.8 1.5 -10 0C-2.9 -2 -1.8 -3 0 -11Z" />
  </defs>;
});

function Trail({ front, spin, theta }: { front: boolean; spin: number; theta: number }) {
  return <g className={front ? 'trail near' : 'trail far'}>
    {Array.from({ length: 7 }, (_, i) => {
      const a = theta - i * .095, x = Math.cos(a), y = Math.sin(a);
      const near = ease((y + .09) / .18);
      return <circle key={i} cx={50 + 46 * x} cy={55 - 4 * x + 11.6 * y} r={i ? 3.55 - i * .42 : 4.8}
        fill={i ? '#6272ff' : '#fff'} stroke={i ? 'none' : '#5165ed'} strokeWidth="1.7"
        opacity={spin * (1 - i * .145) * (front ? near : 1 - near)} />;
    })}
  </g>;
}

function usePose(motion: XiaowaiMotion) {
  const svg = useRef<SVGSVGElement>(null);
  const [pose, setPose] = useState(() => sample(motion, 0));
  const last = useRef<{ motion: XiaowaiMotion; pose: Pose } | null>(null);
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const hoverTarget = motion === 'brand' ? svg.current?.parentElement : null;
    const from = last.current?.motion === motion ? undefined : last.current?.pose;
    let frame: number | undefined;
    function cancel() {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
    }
    function draw(ms: number) {
      const next = sample(motion, ms, media.matches, from);
      last.current = { motion, pose: next };
      setPose(next);
    }
    function settle() {
      cancel();
      draw(0);
    }
    function preferenceChanged() {
      if (media.matches) settle();
    }
    function play() {
      if (media.matches || frame !== undefined) return;
      const start = window.performance.now();
      function tick(now: number) {
        const elapsed = Math.max(0, now - start);
        draw(elapsed);
        frame = !media.matches && elapsed < durations[motion] ? window.requestAnimationFrame(tick) : undefined;
      }
      frame = window.requestAnimationFrame(tick);
    }
    settle();
    if (motion === 'brand') hoverTarget?.addEventListener('pointerenter', play);
    else play();
    media.addEventListener('change', preferenceChanged);
    return () => {
      cancel();
      hoverTarget?.removeEventListener('pointerenter', play);
      media.removeEventListener('change', preferenceChanged);
    };
  }, [motion]);
  return { svg, pose };
}

export function Xiaowai({ motion }: { motion: XiaowaiMotion }) {
  return <Artwork motion={motion} {...usePose(motion)} />;
}

export function StaticXiaowai() {
  return <Artwork pose={sample('wake', 0, true)} />;
}

function Artwork({ motion, svg, pose: p }: { motion?: XiaowaiMotion; svg?: React.Ref<SVGSVGElement>; pose: Pose }) {
  const id = useId();
  const brand = motion === 'brand';
  const orbit = `translate(0 ${p.lag}) rotate(${p.ring} 50 56)`;
  const open = ease((p.open - .19) / .23);
  const hem = 86 - p.tail * 2;
  const spark = '#' + id + '-spark';
  return <svg ref={svg} className="xiaowai" data-motion={motion} aria-hidden="true" viewBox="0 0 100 100"
    width="28" height="28" style={svg ? { pointerEvents: 'none', overflow: 'visible', flexShrink: 0 } : undefined}>
    <Paint id={id} />
    <g className="flight" transform={`translate(${p.x} ${p.y})`}>
      <g className="tilt" transform={`rotate(${p.lean} 50 50)`}>
        <g className="orbit back" transform={orbit}>
          <path d="M3 62C3 50 31 42 57 42C80 42 98 47 98 55L90 58C90 53 70 51 55 52S16 57 12 64Z" fill={`url(#${id}-blue)`} />
          <path d="M5 60Q15 41 70 43Q94 45 97 54" stroke="#aabfff" fill="none" strokeWidth="2" />
          <Trail front={false} spin={p.spin} theta={p.theta} />
        </g>
        <g className="ghost" transform={`translate(50 64) scale(${1 / Math.sqrt(p.stretch)} ${p.stretch}) translate(-50 -64)`}>
          <path className="cloak" fill={`url(#${id}-ink)`} stroke={brand ? `url(#${id}-edge)` : '#aabbff'}
            strokeWidth={brand ? 2.5 : 3.6} strokeLinejoin="round"
            d={`M21 58C21 39 28 17 49 14C72 11 82 29 81 52L80 72C79 87 71 88 64 ${82 + p.tail * 2}L58 77C55 76 52 ${hem} 46 ${hem}C40 87 38 77 34 78C29 79 20 ${88 + p.tail * 3} 19 75Z`} />
          <path d="M28 37Q34 19 51 18" stroke="#bfcfff" opacity=".24" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <g className="face" transform={`translate(${p.face} 0)`}>
            {['left', 'right'].map((side, i) => <g key={side} transform={i ? 'translate(67.6 39)' : 'translate(46 39.8)'}>
              <g className={`eye ${side}`} transform={`scale(1 ${Math.max(.001, p.open)})`} opacity={open}>
                <ellipse rx={i ? 8.6 : 9.3} ry="13.1" fill={`url(#${id}-whites)`} />
                <g className="pupil" transform={`translate(${p.gx} ${p.gy})`}>
                  <ellipse rx="4.6" ry="7.7" fill="#19182c" />
                  <circle cx="1" cy="-3.7" r="1.42" fill="white" />
                </g>
              </g>
              <path className="lid" d={`M-6.8 1Q0 ${7 - 18 * p.smile} 6.8 1`} opacity={1 - open}
                fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" />
            </g>)}
          </g>
        </g>
        <g className="orbit front" transform={orbit}>
          <path d="M3 62C3 75 29 76 58 73C82 70 99 62 98 54C97 51 94 49 90 48C95 57 70 62 53 63C30 65 12 63 12 59L7 57Q3 59 3 62Z" fill={`url(#${id}-blue)`} />
          <path d="M3 60C4 71 30 73 57 70C83 67 99 60 98 53Q97 49 91 48C94 55 72 60 52 61C26 63 12 60 14 56L14 52Q3 56 3 60Z" fill={`url(#${id}-metal)`} />
          <path d="M6 57C3 65 23 71 57 67C75 65 94 59 96 54" stroke="#f7fcff" strokeWidth="2.15" fill="none" strokeLinecap="round" />
          <Trail front spin={p.spin} theta={p.theta} />
        </g>
      </g>
    </g>
    <g className="star" transform={`translate(${14 - 4 * p.sparks} ${24 - 11 * p.sparks}) rotate(${p.twist} 0 0) scale(${p.star})`}>
      <use href={spark} fill={brand ? '#5767ef' : '#bbc9ff'} />
    </g>
    <g className="echo" opacity={p.sound} transform={`translate(81 27) scale(${p.surge}) translate(-81 -27)`}
      fill="none" stroke="#8294ff" strokeWidth="4.4" strokeLinecap="round">
      <path d="M81 18Q88 21 89 28" />
      <path d="M85 8Q98 15 98 25" />
    </g>
    <g className="extra" opacity={p.sparks} transform={`translate(84 42) scale(${.7 + .28 * p.sparks}) translate(-84 -42)`}>
      <use href={spark} x="84" y="11" fill="#869fff" />
      <use href={spark} transform="translate(88 74) scale(.63)" fill="#6472ed" />
    </g>
  </svg>;
}
