import { createRoot } from 'react-dom/client';
import { ArrowUp, X } from 'reicon-react';
import type { GuideBridge } from '../preload/drag.ts';
import './drag.css';

declare global { interface Window { guide: GuideBridge } }
const guide = window.guide;
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') guide.close();
});

guide.receive(async ({ name, id, png }) => {
  const pane = id === 'screen' ? '录屏与系统录音' : '辅助功能';
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
  createRoot(document.getElementById('root')!).render(
    <main aria-label={`${pane}授权引导`}>
      <header>
        <span className="arrow"><ArrowUp size={18} /></span>
        <span id="instruction">{id === 'screen' ? '拖到“录屏与系统录音”，避开仅录音列表' : '拖到上方“辅助功能”列表，然后打开开关'}</span>
        <button aria-label="关闭引导" onClick={guide.close}><X size={15} /></button>
      </header>
      <button className="source" draggable aria-describedby="instruction" aria-label={`${name}.app，按回车在访达中显示`}
        onClick={event => { if (event.detail === 0) guide.reveal(); }}
        onDragStart={event => { event.preventDefault(); guide.drag(); }}>
        <canvas width={bitmap.width} height={bitmap.height} aria-hidden="true"
          ref={el => { el?.getContext('2d')?.drawImage(bitmap, 0, 0); }} />
        <strong>{name}</strong>
        <span className="shortcut">回车定位应用</span>
        <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
          {[3, 9, 15].map(y => <g key={y}><circle cx="3" cy={y} r="1.5"/><circle cx="9" cy={y} r="1.5"/></g>)}
        </svg>
      </button>
    </main>,
  );
});
