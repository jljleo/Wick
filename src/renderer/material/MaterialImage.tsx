import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { MaterialNote } from '../../electron/material-contract.ts';

type Region = NonNullable<MaterialNote['region']>;
type Props = {
  src: string;
  title: string;
  image: RefObject<HTMLImageElement | null>;
  notes: MaterialNote[];
  region?: Region;
  onRegion: (value?: Region) => void;
  disabled: boolean;
};

function point(event: PointerEvent<HTMLImageElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
}

export function MaterialImage({ src, title, image, notes, region, onRegion, disabled }: Props) {
  const start = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  function draw(event: PointerEvent<HTMLImageElement>) {
    const from = start.current;
    if (disabled || !from || from.id !== event.pointerId) return;
    const to = point(event);
    const width = Math.abs(from.x - to.x);
    const height = Math.abs(from.y - to.y);
    onRegion(width && height ? { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width, height } : undefined);
  }
  function adjust(event: KeyboardEvent<HTMLImageElement>) {
    if (disabled || !['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Enter', 'Delete'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Delete') return onRegion();
    const { x, y, width, height } = region ?? { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const dx = event.key === 'ArrowLeft' ? -0.025 : event.key === 'ArrowRight' ? 0.025 : 0;
    const dy = event.key === 'ArrowUp' ? -0.025 : event.key === 'ArrowDown' ? 0.025 : 0;
    onRegion(event.shiftKey
      ? { x, y, width: Math.min(1 - x, Math.max(0.025, width + dx)), height: Math.min(1 - y, Math.max(0.025, height + dy)) }
      : { x: Math.min(1 - width, Math.max(0, x + dx)), y: Math.min(1 - height, Math.max(0, y + dy)), width, height });
  }

  function box(area: Region, id?: number) {
    const x = area.x * 100 + '%';
    const y = area.y * 100 + '%';
    return <g key={id ?? 'selection'}>
      <rect x={x} y={y} width={area.width * 100 + '%'} height={area.height * 100 + '%'}
        strokeDasharray={id ? undefined : '4 2'} />
      {id && <text x={x} y={y} dx={3} dy={14}>{id}</text>}
    </g>;
  }

  return <div className="material-reader">
    <div className="relative">
      <img ref={image} className="w-full cursor-crosshair touch-none select-none" src={src} alt={title}
        tabIndex={disabled ? -1 : 0} draggable={false} onKeyDown={adjust}
        title="拖动框选，或按回车开始，方向键移动，Shift 加方向键调整大小，Delete 清除"
        onPointerDown={event => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = { ...point(event), id: event.pointerId };
        }}
        onPointerMove={draw}
        onPointerUp={event => { draw(event); start.current = undefined; }}
        onPointerCancel={() => { start.current = undefined; onRegion(); }} />
      <svg className="material-overlay" aria-hidden="true">
        {notes.map((note, index) => note.region && box(note.region, index + 1))}
        {region && box(region)}
      </svg>
    </div>
  </div>;
}

export async function copyImage(image: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法读取图片。');
  context.drawImage(image, 0, 0);
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
  if (!png) throw new Error('无法复制图片。');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
