import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { TaskDetail } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';

type Screenshot = { key: string; sessionId: string; eventId: number; path: string };

export function ArtifactGallery({ detail }: { detail: TaskDetail }) {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const items: Screenshot[] = detail.events.flatMap(event => (event.browser?.screenshots ?? []).map(path => ({ key: `${event.agentId}:${event.id}:${path}`, sessionId: event.agentId, eventId: event.id, path })));
  const fingerprint = items.map(item => item.key).join('\n');
  useEffect(() => {
    let active = true;
    for (const item of items) {
      void getDesktopApi().getTaskScreenshot({ taskId: detail.task.id, sessionId: item.sessionId, eventId: item.eventId, path: item.path })
        .then(src => { if (active) setImages(current => ({ ...current, [item.key]: src })); })
        .catch(() => { if (active) setImages(current => ({ ...current, [item.key]: null })); });
    }
    return () => { active = false; };
  }, [detail.task.id, fingerprint]);
  if (!items.length) return null;
  return <section className="artifact-gallery" aria-label="交付物"><h2>交付物（Artifact）</h2><div className="artifact-grid">
    {items.map(item => images[item.key] === null ? <span key={item.key} role="status">截图不可用</span> : images[item.key] ? <button type="button" key={item.key} onClick={() => setSelected(item.key)} aria-label="预览截图"><img src={images[item.key] ?? ''} alt="任务截图" onError={() => setImages(current => ({ ...current, [item.key]: null }))} /></button> : <span key={item.key}>加载截图…</span>)}
  </div><Dialog.Root open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}><Dialog.Portal><Dialog.Overlay className="workbench-overlay" /><Dialog.Content className="workbench-dialog artifact-dialog"><Dialog.Title>截图预览</Dialog.Title><Dialog.Description>任务执行中保存的截图。</Dialog.Description>
    {selected && images[selected] && <img src={images[selected]} alt="截图预览" />}<Dialog.Close asChild><button type="button">关闭</button></Dialog.Close>
  </Dialog.Content></Dialog.Portal></Dialog.Root></section>;
}
