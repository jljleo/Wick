import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ChevronLeft, CloseCircle } from 'reicon-react';
import { IconButton } from './controls.tsx';

export type ModalProps = {
  title: string; icon?: ReactNode; children: ReactNode; close(): void; back?: () => void; step?: string;
};

export function Modal({ title, icon, children, close, back, step }: ModalProps) {
  const popup = useRef<HTMLDivElement>(null);
  const target = () => popup.current?.querySelector<HTMLElement>('[data-focus]:not(:disabled)')
    ?? popup.current?.querySelector<HTMLElement>('[aria-label="关闭"]');
  useLayoutEffect(() => { target()?.focus(); }, [step, title]);
  return <Dialog.Root open onOpenChange={(open, details) => {
    if (!open && !(details.event instanceof KeyboardEvent && details.event.isComposing)) close();
  }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="dialog-backdrop" />
      <Dialog.Popup className="dialog" ref={popup} initialFocus={target}
        onKeyDownCapture={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
        }}>
        <div className="head">
          {back && <IconButton label="返回" className="icon" onClick={back}><ChevronLeft /></IconButton>}
          {icon}
          <Dialog.Title className="grow">{title}</Dialog.Title>
          <IconButton label="关闭" className="icon" onClick={close}><CloseCircle /></IconButton>
        </div>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
