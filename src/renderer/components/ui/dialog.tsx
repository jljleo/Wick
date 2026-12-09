import type { ComponentProps, HTMLAttributes } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '../../lib/cn.ts';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

// 默认层用于普通弹窗；嵌套层保证 QuickLook 内再开的媒体预览压暗并盖住下层弹窗。
export type DialogLayer = 'base' | 'nested';
const LAYER_CLASSES: Record<DialogLayer, { overlay: string; content: string }> = {
  base: { overlay: 'z-70', content: 'z-80' },
  nested: { overlay: 'z-[85]', content: 'z-[90]' },
};

export function DialogOverlay({ className, layer = 'base', ...props }: ComponentProps<typeof DialogPrimitive.Overlay> & { layer?: DialogLayer }) {
  return (
    <DialogPrimitive.Overlay
      className={cn('fixed inset-0 bg-black/55 backdrop-blur-[2px]', LAYER_CLASSES[layer].overlay, className)}
      {...props}
    />
  );
}

export function DialogContent({ className, layer = 'base', ...props }: ComponentProps<typeof DialogPrimitive.Content> & { layer?: DialogLayer }) {
  return (
    <DialogPrimitive.Content
      data-dialog-content="true"
      className={cn(
        'fixed top-1/2 left-1/2 max-h-[88vh] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-popover)] focus:outline-none',
        LAYER_CLASSES[layer].content,
        className,
      )}
      {...props}
    />
  );
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-2', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-5 flex justify-end gap-2', className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('m-0 text-[16px] font-semibold text-[var(--text-primary)]', className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('m-0 text-[14px] leading-relaxed text-[var(--text-secondary)]', className)}
      {...props}
    />
  );
}
