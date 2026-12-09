import { useState, type JSX } from 'react';
import { imageFilesFromDataTransfer } from '../components/ImageContextBar.tsx';
import { getDesktopApi } from '../lib/bridge.ts';
import { useAppStore } from '../store/app-store.ts';

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp)$/i;
// 只有宿主真正能解码的位图算图片；svg 之类带 image/ 前缀的文件会在下游失败。
const IMAGE_MIME_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;

const isImageFile = (file: File): boolean => IMAGE_MIME_RE.test(file.type) || IMAGE_EXTENSION_RE.test(file.name);

export interface IslandDropZoneProps {
  onDropNotice: (notice: string | null) => void;
  onOpenDrawer: () => void;
}

export function IslandDropZone({ onDropNotice, onOpenDrawer }: IslandDropZoneProps): JSX.Element {
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const [busy, setBusy] = useState(false);

  const drop = async (dataTransfer: DataTransfer) => {
    if (busy) return;
    setBusy(true);
    try {
      const files = await imageFilesFromDataTransfer(dataTransfer);
      const images = files.filter(isImageFile);
      const others = files.filter(file => !isImageFile(file));
      if (images.length) await stageImageFiles('companion', images, 'drop');
      if (others.length) {
        const paths = others.map(file => getDesktopApi().getPathForFile(file) || file.name);
        // 只列前 3 个，但被省略时总数必须报全部未投喂文件。
        const overview = paths.slice(0, 3).join('、') + (paths.length > 3 ? ` 等 ${paths.length} 个` : '');
        const prefix = images.length ? `已暂存 ${images.length} 张图片；` : '';
        onDropNotice(`${prefix}未投喂非图片文件：${overview}。Wave 1 仅支持图片直接投喂，普通本地文件将于 Wave 5 接入。`);
      } else {
        onDropNotice(null);
      }
      onOpenDrawer();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="island-drop-zone"
      className="island-drop-zone"
      onDragOver={event => {
        if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
      }}
      onDrop={event => {
        event.preventDefault();
        void drop(event.dataTransfer);
      }}
    >
      <span className="island-drop-title">{busy ? '正在整理投喂内容…' : '松手投喂给 WALLA'}</span>
      <span className="island-drop-hint">图片立即可用 · 普通本地文件 Wave 5 接入</span>
    </div>
  );
}
