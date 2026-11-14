import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setNonce } from 'get-nonce';
import { App } from './app/App.tsx';
import { ConfirmExecutionProvider } from './hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from './hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from './hooks/use-ui-settings.tsx';
import { installRendererDiagnostics } from './lib/diagnostics.ts';
import './styles/app.css';

if (window.goallead.cspNonce) setNonce(window.goallead.cspNonce);
installRendererDiagnostics();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: true, staleTime: 1000 },
    mutations: { retry: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider><ConfirmExecutionProvider><App /></ConfirmExecutionProvider></ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>
  </StrictMode>,
);
