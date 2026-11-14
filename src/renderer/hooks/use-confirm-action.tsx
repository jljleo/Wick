import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';

type Confirmation = { title: string; description: string; confirmLabel: string; resolve: (accepted: boolean) => void };
const ConfirmAction = createContext<(confirmation: Omit<Confirmation, 'resolve'>) => Promise<boolean>>(() => Promise.resolve(false));

export function ConfirmActionProvider({ children }: { children: ReactNode }) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const confirmationRef = useRef<Confirmation | null>(null);
  const finish = (accepted: boolean) => {
    confirmationRef.current?.resolve(accepted);
    confirmationRef.current = null;
    setConfirmation(null);
  };
  const confirm = useCallback((input: Omit<Confirmation, 'resolve'>) => new Promise<boolean>(resolve => {
    confirmationRef.current?.resolve(false);
    confirmationRef.current = { ...input, resolve };
    setConfirmation(confirmationRef.current);
  }), []);

  return <ConfirmAction.Provider value={confirm}>
    {children}
    <AlertDialog open={!!confirmation} onOpenChange={next => { if (!next) finish(false); }}>
      <AlertDialogContent id="confirm-action-dialog" aria-modal="true" aria-labelledby="confirm-action-title" aria-describedby="confirm-action-description"
        onOpenAutoFocus={event => {
          event.preventDefault();
          document.getElementById('confirm-action-cancel')?.focus();
        }}>
        <div className="workspace-permission">
          <AlertDialogTitle id="confirm-action-title">{confirmation?.title}</AlertDialogTitle>
          <AlertDialogDescription id="confirm-action-description">{confirmation?.description}</AlertDialogDescription>
          <div className="dialog-actions">
            <Button id="confirm-action-cancel" variant="outline" autoFocus onClick={() => finish(false)}>取消</Button>
            <Button id="confirm-action-confirm" variant="outline" className="danger-text" onClick={() => finish(true)}>{confirmation?.confirmLabel}</Button>
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </ConfirmAction.Provider>;
}

export const useConfirmAction = () => useContext(ConfirmAction);
