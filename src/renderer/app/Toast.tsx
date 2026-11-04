import { useEffect, useState } from 'react';
import { useShell } from '../stores/shell.ts';

export function Toast() {
  const toast = useShell(state => state.toast);
  const sequence = useShell(state => state.toastSequence);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!sequence) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 4500);
    return () => clearTimeout(timer);
  }, [sequence]);
  return <div id="toast" role="alert" hidden={!visible}>{toast}</div>;
}
