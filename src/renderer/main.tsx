import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setNonce } from 'get-nonce';
import './styles/tokens.css';
import './styles/base.css';
import './styles/primitives.css';
import { applyDocumentTheme } from './lib/bridge.ts';
import { App } from './App.tsx';

applyDocumentTheme(window.goallead?.initialTheme ?? 'dark', false);
if (window.goallead?.cspNonce) setNonce(window.goallead.cspNonce);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
