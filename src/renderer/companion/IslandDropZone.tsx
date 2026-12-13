import { useState, type JSX } from 'react';
import { imageFilesFromDataTransfer, isImageFile } from '../components/ImageContextBar.tsx';
import { useAppStore } from '../store/app-store.ts';

export interface IslandDropZoneProps {
  onDropNotice: (notice: string | null) => void;
  onOpenDrawer: () => void;
}

export function IslandDropZone({ onDropNotice, onOpenDrawer }: IslandDropZoneProps): JSX.Element {
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const stageFileContextFiles = useAppStore(state => state.stageFileContextFiles);
  const [busy, setBusy] = useState(false);

  const drop = async (dataTransfer: DataTransfer) => {
    if (busy) return;
    setBusy(true);
    try {
      const files = await imageFilesFromDataTransfer(dataTransfer);
      const images = files.filter(isImageFile);
      const others = files.filter(file => !isImageFile(file));
      if (images.length) await stageImageFiles('companion', images, 'drop');
      const stagedFiles = others.length ? await stageFileContextFiles('companion', others) : false;
      if (others.length) {
        // 只列前 3 个，但被省略时总数必须报全部文件。
        const names = others.slice(0, 3).map(file => file.name).join('、')
          + (others.length > 3 ? ` 等 ${others.length} 个` : '');
        const prefix = images.length ? `已暂存 ${images.length} 张图片；` : '';
        onDropNotice(stagedFiles
          ? `${prefix}已附带只读本地文件：${names}。`
          : `${prefix}未能附带本地文件：${names}，请查看抽屉里的原因。`);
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
      <span className="island-drop-hint">图片立即可用 · 本地文件只读附带</span>
    </div>
  );
}
