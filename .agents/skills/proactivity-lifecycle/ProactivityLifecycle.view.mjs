export const title = 'WALLA Proactivity Gate Lifecycle';

const commitment = (v) => {
  if (v.status1 === 'pending') return 'Pending';
  if (v.status1 === 'offered') return 'Offer shown';
  if (v.status1 === 'resolved') return 'Resolved silently';
  if (v.status1 === 'unverifiable') return 'Unverifiable';
  if (v.status1 === 'expired') return 'Expired (missed)';
  if (v.status1 === 'cancelled') return 'Cancelled';
  return String(v.status1);
};

const system = (v) => {
  if (v.power === 'stopped') return 'Stopped';
  if (v.power === 'suspended') return 'Suspended';
  if (v.settings === 'disabled') return 'Disabled';
  if (v.gate !== 'idle') return 'Checking commitment';
  if (v.queued && v.queued.length) return 'Due, queued';
  return 'Watching';
};

export function state(v) {
  return {
    System: system(v),
    Commitment: commitment(v),
  };
}

export function group(v) {
  if (v.power === 'stopped') return 'ended';
  if (v.settings === 'disabled') return 'disabled';
  if (v.gate !== 'idle') return 'checking';
  if (v.status1 === 'cancelled' || v.status1 === 'expired') return 'closed';
  if (v.status1 === 'offered' || v.status1 === 'resolved' || v.status1 === 'unverifiable') return 'settled';
  return 'steady';
}

export const colors = {
  steady: 'blue',
  checking: 'orange',
  settled: 'teal',
  closed: 'tan',
  disabled: 'purple',
  ended: 'pink',
};

export function step(action, from, to) {
  switch (action) {
    case 'Tick': return 'the 30s tick queues a due commitment';
    case 'MutedDrop': return 'gate 1 drops a muted trigger';
    case 'CapDrop': return 'the daily budget is spent';
    case 'StaleDrop': return 'a stale queued job is dropped';
    case 'Unreadable': return 'the evidence is unreadable';
    case 'StartGate': return 'one gate call starts';
    case 'GateResolved': return 'evidence says resolved';
    case 'GateOffers': return 'evidence still needs your decision';
    case 'GateUnverifiable': return 'evidence is unverifiable';
    case 'GateStale': return 'the commitment changed during checking';
    case 'GateFail': return 'the gate call fails';
    case 'Cancel': return 'the user cancels the commitment';
    case 'Disable': return 'the user disables proactivity';
    case 'Enable': return 'the user re-enables proactivity';
    case 'Suspend': return 'the Mac suspends or WALLA shuts down';
    case 'Unlock': return 'the Mac wakes';
    case 'Stop': return 'WALLA shuts down';
    case 'MarkOverdue': return 'the commitment window passes';
    case 'Sweep': return 'a zero-model sweep expires it';
    case 'Mute': return 'a matching mute rule turns on';
    case 'ExpireMute': return 'the mute rule expires';
    case 'Done': return 'stopped (done)';
    default: return action;
  }
}
