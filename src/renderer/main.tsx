import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setNonce } from 'get-nonce';
import './styles/app.css';
import { applyDocumentTheme } from './lib/bridge.ts';
import { App } from './App.tsx';
import { MaterialPanel } from './material/MaterialPanel.tsx';

const windowKind = new URLSearchParams(window.location.search).get('window');
if (windowKind === 'companion') document.documentElement.dataset.window = windowKind;
applyDocumentTheme(window.wick?.initialTheme ?? 'dark', false);
if (window.wick?.cspNonce) setNonce(window.wick.cspNonce);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {windowKind === 'material' ? <MaterialPanel /> : <App />}
  </StrictMode>,
);
