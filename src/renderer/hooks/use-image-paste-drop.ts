import { useCallback } from 'react';
import type { ClipboardEvent, DragEvent } from 'react';
import { imageFilesFromDataTransfer } from '../components/ImageContextBar.tsx';

type StageSource = 'paste' | 'drop';

/** 图片粘贴/拖放：抽屉与工作台共用同一套判定，避免「有文件却没 preventDefault」的分叉。 */
export function useImagePasteDrop({
  disabled = false,
  stage,
}: {
  disabled?: boolean;
  stage: (files: File[], source: StageSource) => void;
}): {
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
} {
  const onPaste = useCallback((event: ClipboardEvent<HTMLElement>) => {
    if (disabled) return;
    const data = event.clipboardData;
    const hasFiles = data.files.length > 0 || Array.from(data.items).some(item => item.kind === 'file');
    if (!hasFiles) return;
    event.preventDefault();
    void imageFilesFromDataTransfer(data).then(files => {
      if (files.length) stage(files, 'paste');
    });
  }, [disabled, stage]);

  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!disabled && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
  }, [disabled]);

  const onDrop = useCallback((event: DragEvent<HTMLElement>) => {
    if (disabled) return;
    event.preventDefault();
    void imageFilesFromDataTransfer(event.dataTransfer).then(files => {
      if (files.length) stage(files, 'drop');
    });
  }, [disabled, stage]);

  return { onPaste, onDragOver, onDrop };
}
