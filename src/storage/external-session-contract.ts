export type ExternalDispatch = {
  dispatchId: string;
  externalSessionId: string;
  homeRunId: string;
  kind: 'initial' | 'supplement' | 'evidence_followup';
  userRawText: string;
  deliveryMode: 'started' | 'appended_current_turn' | 'queued_next_turn';
  receiptState: 'queued' | 'accepted' | 'running' | 'completed' | 'failed' | 'unknown';
  externalTurnId: string | null;
  createdAt: string;
};

export type ExternalSession = {
  externalSessionId: string;
  provider: 'codex';
  externalThreadId: string;
  projectPath: string;
  title: string;
  followState: 'following' | 'stopped';
  lastKnownStatus: 'idle' | 'running' | 'waiting_external' | 'completed' | 'failed' | 'interrupted' | 'unreachable';
  activeTurnId: string | null;
  lastVerifiedTurnId: string | null;
  lastNotifiedTurnId: string | null;
  dispatches: ExternalDispatch[];
};

export type NativeResult = { target: 'desktop' | 'terminal' } | {
  target: 'manual_command'; message: string; command: string; projectPath: string; externalThreadId: string;
};
