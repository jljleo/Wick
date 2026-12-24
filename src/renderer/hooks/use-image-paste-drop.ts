import { useCallback } from 'react';
import type { ClipboardEvent, DragEvent } from 'react';
import { imageFilesFromDataTransfer, isImageFile } from '../components/ImageContextBar.tsx';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';

export async function splitTransfer(data: DataTransfer) {
  const files = await imageFilesFromDataTransfer(data);
  return { images: files.filter(isImageFile), others: files.filter(file => !isImageFile(file)) };
}

/** 图片粘贴/拖放：抽屉与工作台共用同一套判定，避免「有文件却没 preventDefault」的分叉。 */
export function useImagePasteDrop({
  disabled = false,
  scope,
}: {
  disabled?: boolean;
  scope: ScreenInputScope;
}): {
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
} {
  const stage = useAppStore(state => state.stageTransfer);
  const onPaste = useCallback((event: ClipboardEvent<HTMLElement>) => {
    if (disabled) return;
    const data = event.clipboardData;
    const hasFiles = data.files.length > 0 || Array.from(data.items).some(item => item.kind === 'file');
    if (!hasFiles) return;
    event.preventDefault();
    void stage(scope, 'paste', splitTransfer(data));
  }, [disabled, scope, stage]);

  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!disabled && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
  }, [disabled]);

  const onDrop = useCallback((event: DragEvent<HTMLElement>) => {
    if (disabled) return;
    event.preventDefault();
    void stage(scope, 'drop', splitTransfer(event.dataTransfer));
  }, [disabled, scope, stage]);

  return { onPaste, onDragOver, onDrop };
}
