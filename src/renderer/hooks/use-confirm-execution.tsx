import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';

type Resolver = (accepted: boolean) => void;
const ExecutionConfirmation = createContext<() => Promise<boolean>>(() => Promise.resolve(false));
export const LOCAL_EXECUTION_CONSENT_KEY = 'codelead-local-execution-v2';

export function ConfirmExecutionProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const resolver = useRef<Resolver | null>(null);
  const sessionAccepted = useRef(false);

  useEffect(() => {
    try { sessionAccepted.current ||= localStorage.getItem(LOCAL_EXECUTION_CONSENT_KEY) === 'accepted'; } catch { /* Storage is optional. */ }
  }, []);

  const confirm = useCallback(() => {
    if (sessionAccepted.current) return Promise.resolve(true);
    if (resolver.current) return new Promise<boolean>(resolve => {
      const previous = resolver.current!;
      resolver.current = value => { previous(value); resolve(value); };
    });
    setOpen(true);
    return new Promise<boolean>(resolve => { resolver.current = resolve; });
  }, []);

  const finish = (accepted: boolean) => {
    if (accepted) {
      sessionAccepted.current = true;
      try { localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted'); } catch { /* Storage is optional. */ }
    }
    setOpen(false);
    resolver.current?.(accepted);
    resolver.current = null;
  };

  return (
    <ExecutionConfirmation.Provider value={confirm}>
      {children}
      <AlertDialog open={open} onOpenChange={next => { if (!next) finish(false); }}>
        <AlertDialogContent id="local-execution-dialog" aria-labelledby="local-execution-title" aria-describedby="local-execution-description local-execution-privacy">
          <div className="workspace-permission">
            <AlertDialogTitle id="local-execution-title">允许本地任务执行？</AlertDialogTitle>
            <AlertDialogDescription id="local-execution-description">Agent 将读取并操作已授权的标签页；提交、删除等网页操作会产生真实后果。</AlertDialogDescription>
            <p id="local-execution-privacy">任务内容、页面结构和截图会发送给所选模型供应商；不会关闭你的浏览器或标签页。</p>
            <div className="dialog-actions"><Button id="decline-local-execution" variant="outline" autoFocus onClick={() => finish(false)}>暂不执行</Button><Button id="accept-local-execution" onClick={() => finish(true)}>允许执行</Button></div>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </ExecutionConfirmation.Provider>
  );
}

export const useConfirmExecution = () => useContext(ExecutionConfirmation);
