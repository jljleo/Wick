import type { AppTheme, WickApi } from '../electron/contract.ts';

declare global {
  interface Window {
    wick: WickApi & { cspNonce: string; initialTheme: AppTheme };
  }
}
