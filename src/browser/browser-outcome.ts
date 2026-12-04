import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';

const mutatingBrowserActions = new Set(['open_tab', 'navigate', 'click', 'fill', 'press']);
const preExecutionErrorCodes = new Set(['BRIDGE_UNAVAILABLE', 'TAB_NOT_FOUND', 'STALE_REF']);

export function browserOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined) {
  if (!run || !['failed', 'cancelled', 'interrupted'].includes(run.status)) return false;
  return (events ?? []).some(event => {
    if (event.runId !== run.id) return false;
    const action = event.browserAction;
    if (!action || !mutatingBrowserActions.has(action.name)) return false;
    if (action.outcome === 'completed') return true;
    return !action.code || !preExecutionErrorCodes.has(action.code);
  });
}
