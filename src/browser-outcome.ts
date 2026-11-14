import type { AgentStoredEvent, AgentTurn } from './agent-contract.ts';

export function browserOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined) {
  if (!run || !['failed', 'cancelled', 'interrupted'].includes(run.status)) return false;
  const browserEvents = (events ?? []).filter(event => event.runId === run.id && event.browser);
  const finished = new Set(browserEvents
    .filter(event => event.browser?.phase === 'finished')
    .map(event => event.browser!.executionId));
  return browserEvents.some(event => event.browser!.phase === 'finished'
    ? event.browser!.outcome !== 'unavailable'
    : !finished.has(event.browser!.executionId));
}
