import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { NativeDialog } from '../components/native-dialog.tsx';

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
    <NativeDialog id="confirm-action-dialog" open={!!confirmation} onOpenChange={next => { if (!next) finish(false); }} titleId="confirm-action-title" descriptionId="confirm-action-description">
      <header className="dialog-heading"><h2 id="confirm-action-title">{confirmation?.title}</h2></header>
      <div className="workspace-permission">
        <p id="confirm-action-description">{confirmation?.description}</p>
        <div className="dialog-actions">
          <button className="button" type="button" autoFocus onClick={() => finish(false)}>取消</button>
          <button className="button danger-text" type="button" onClick={() => finish(true)}>{confirmation?.confirmLabel}</button>
        </div>
      </div>
    </NativeDialog>
  </ConfirmAction.Provider>;
}

export const useConfirmAction = () => useContext(ConfirmAction);
