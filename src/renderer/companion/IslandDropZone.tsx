import { useState, type JSX } from 'react';
import { splitTransfer } from '../hooks/use-image-paste-drop.ts';
import { useAppStore } from '../store/app-store.ts';
import { islandScope } from './use-island-drafts.ts';

export interface IslandDropZoneProps {
  destination: string;
  onDropNotice: (notice: string | null) => void;
  onOpenDrawer: () => void;
}

export function IslandDropZone({ destination, onDropNotice, onOpenDrawer }: IslandDropZoneProps): JSX.Element {
  const stage = useAppStore(state => state.stageTransfer);
  const [busy, setBusy] = useState(false);

  const drop = async (dataTransfer: DataTransfer) => {
    if (busy) return;
    if (destination.startsWith('codex:')) {
      onDropNotice('Codex 追问只支持文字，附件没有发送。');
      onOpenDrawer();
      return;
    }
    setBusy(true);
    try {
      const batch = await stage(islandScope(destination), 'drop', splitTransfer(dataTransfer));
      if (!batch) {
        onDropNotice(null);
        onOpenDrawer();
        return;
      }
      const { images, others, stagedFiles } = batch;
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
      <span className="island-drop-title">{busy ? '正在整理投喂内容…' : '松手投喂给 Wick'}</span>
      <span className="island-drop-hint">图片立即可用 · 本地文件只读附带</span>
    </div>
  );
}
