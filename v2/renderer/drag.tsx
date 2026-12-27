import { createRoot } from 'react-dom/client';
import { ArrowUp, Mic, X } from 'reicon-react';
import type { GuideBridge } from '../preload/drag.ts';
import { Button } from './ui/basic.tsx';
import { Hint } from './ui/hint.tsx';
import './ui/embedded-font.ts';
import './drag.css';

declare global { interface Window { guide: GuideBridge } }
const guide = window.guide;
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') guide.close();
});

guide.receive(async ({ name, id, png, restricted }) => {
  const mic = id === 'microphone';
  const pane = mic ? '麦克风' : id === 'screen' ? '录屏与系统录音' : '辅助功能';
  const instruction = mic
    ? restricted ? '麦克风访问受限制' : '在“麦克风”列表中找到下方应用'
    : id === 'screen' ? '拖到“录屏与系统录音”，避开仅录音列表' : '拖到上方“辅助功能”列表，然后打开开关';
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
  const shortcut = '单击或回车在访达中显示';
  let dragged = false;
  const app = <>
    <canvas width={bitmap.width} height={bitmap.height} aria-hidden="true"
      ref={el => { el?.getContext('2d')?.drawImage(bitmap, 0, 0); }} />
    <strong>{name}</strong>
  </>;
  createRoot(document.getElementById('root')!).render(
    <main aria-label={`${pane}授权引导`}>
      <header>
        <span className="arrow">{mic ? <Mic size={16} /> : <ArrowUp size={18} />}</span>
        <span id="instruction">{instruction}</span>
        <Hint text="关闭引导 (Esc)" side="left">
          <Button aria-label="关闭引导" onClick={guide.close}><X size={15} /></Button>
        </Hint>
      </header>
      {mic ? (
        <div className="mic-row">
          {app}
          <span>{restricted ? '当前无法更改' : '打开右侧开关'}</span>
        </div>
      ) : (
        <Button className="source" draggable aria-describedby="instruction" aria-label={`${name}.app，${shortcut}`}
          onPointerDown={() => { dragged = false; }}
          onClick={event => { if (!dragged || event.detail === 0) guide.reveal(); }}
          onDragStart={event => { event.preventDefault(); dragged = true; guide.drag(); }}>
          {app}
          <span className="shortcut">{shortcut}</span>
          <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
            {[3, 9, 15].map(y => <g key={y}><circle cx="3" cy={y} r="1.5"/><circle cx="9" cy={y} r="1.5"/></g>)}
          </svg>
        </Button>
      )}
    </main>,
  );
});
