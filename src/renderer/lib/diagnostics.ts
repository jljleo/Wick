import type { RendererDiagnosticEvent } from '../../electron/contract.ts';

export function installRendererDiagnostics() {
  const reportRendererEvent = window.goallead?.reportRendererEvent;
  if (!reportRendererEvent) return;
  const report = (event: RendererDiagnosticEvent, error: unknown) => {
    void Promise.resolve(reportRendererEvent({
      event,
      errorName: error instanceof Error ? error.name : typeof error,
    })).catch(() => {});
  };
  window.addEventListener('error', event => report('renderer.error', event.error));
  window.addEventListener('unhandledrejection', event => report('renderer.unhandledrejection', event.reason));
}
