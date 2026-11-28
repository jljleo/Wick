import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';

const mutatingBrowserActions = new Set(['open_tab', 'navigate', 'click', 'fill', 'press']);
const preExecutionErrorCodes = new Set(['BRIDGE_UNAVAILABLE', 'TAB_NOT_FOUND', 'STALE_REF']);

export function browserOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined) {
  if (!run || !['failed', 'cancelled', 'interrupted'].includes(run.status)) return false;
  const runEvents = (events ?? []).filter(event => event.runId === run.id);
  const browserEvents = runEvents.filter(event => event.browser);
  const finished = new Set(browserEvents
    .filter(event => event.browser?.phase === 'finished')
    .map(event => event.browser!.executionId));
  if (browserEvents.some(event => event.browser!.phase === 'finished'
    ? event.browser!.outcome !== 'unavailable'
    : !finished.has(event.browser!.executionId))) {
    return true;
  }
  return runEvents.some(event => {
    const action = event.browserAction;
    if (!action || !mutatingBrowserActions.has(action.name)) return false;
    if (action.outcome === 'completed') return true;
    return !action.code || !preExecutionErrorCodes.has(action.code);
  });
}
