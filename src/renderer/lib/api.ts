import type { GoalLeadApi } from '../../electron/contract.ts';

declare global {
  interface Window {
    goallead: GoalLeadApi & { cspNonce?: string };
  }
}

export const api: GoalLeadApi = window.goallead;
