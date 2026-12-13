export const title = 'WALLA Memory & Dreamer Concurrency Protocol';

export function state(v) {
  if (v.committedWhileDisabled) return 'Dreamer committed after disable';
  if (v.priorDayQuotaCarried) return 'Prior-day quota carried over';
  if (v.overwroteExplicit) return 'Explicit memory overwritten';
  if (v.resurrectedTombstone) return 'Retracted topic resurrected';
  if (v.committedAfterAbort) return 'Aborted dream committed';

  const mem = v.memState === 'none'
    ? 'No memory'
    : v.memState === 'inferred'
      ? 'Inferred memory'
      : v.memState === 'explicit'
        ? 'Explicit memory'
        : 'Retracted (tombstone)';

  const dream = v.dreamPhase === 'idle'
    ? (v.enabled ? 'Idle' : 'Disabled')
    : (v.dreamAborted ? 'Aborting dream' : (v.enabled ? 'Dreaming' : 'Dreaming (disabled)'));

  return `${mem} · ${dream}`;
}

export function group(v) {
  if (v.committedWhileDisabled || v.priorDayQuotaCarried || v.overwroteExplicit
      || v.resurrectedTombstone || v.committedAfterAbort) {
    return 'violation';
  }
  if (v.dreamPhase === 'inferring') return 'dreaming';
  if (!v.enabled) return 'disabled';
  return 'steady';
}

export const colors = {
  steady: 'blue',
  dreaming: 'orange',
  disabled: 'tan',
  violation: 'pink',
};

export function step(action, from, to) {
  switch (action) {
    case 'UserRemember': return 'user remembers preference';
    case 'UserCorrect': return 'user edits preference';
    case 'UserRetract': return 'user retracts preference';
    case 'UserToggleEnabled': return to.enabled ? 'user enables cognition' : 'user disables cognition';
    case 'StartAutoDream': return 'idle Dreamer starts';
    case 'StartManualDream': return 'user clicks "Dream now"';
    case 'InterruptDream': return 'user sends / Mac suspends';
    case 'DreamFinishAborted': return 'Dreamer aborts cleanly';
    case 'DreamFinishFailed': return 'Dreamer inference fails';
    case 'DreamCommit': return 'Dreamer commits result';
    case 'NextDay': return 'next UTC day';
    case 'Done': return 'idle (done)';
    default: return action;
  }
}
