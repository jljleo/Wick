import type { AppTheme, GoalLeadApi } from '../electron/contract.ts';

declare global {
  interface Window {
    goallead: GoalLeadApi & { cspNonce: string; initialTheme: AppTheme };
  }
}
