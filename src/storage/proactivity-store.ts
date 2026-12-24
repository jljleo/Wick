// Historical schema only. Keep existing databases and the v9 upgrade compatible.
export const PROACTIVITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS commitments (
  id TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  condition TEXT NOT NULL,
  entity_refs_json TEXT NOT NULL DEFAULT '[]',
  task_id TEXT,
  check_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'resolved_silently', 'offered', 'unverifiable', 'expired_missed', 'cancelled')) DEFAULT 'pending',
  result_summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commitments_status_check ON commitments(status, check_at);
CREATE INDEX IF NOT EXISTS idx_commitments_status_expires ON commitments(status, expires_at);
CREATE TABLE IF NOT EXISTS proactive_offers (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('task_settled', 'commitment_due', 'system_unlock', 'dreamer_candidates', 'external_facts')),
  dedup_key TEXT NOT NULL,
  evidence_fingerprint TEXT NOT NULL,
  category TEXT NOT NULL,
  task_id TEXT,
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  actions_json TEXT NOT NULL DEFAULT '[]',
  preview TEXT NOT NULL DEFAULT '',
  invalidation_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'accepted', 'dismissed', 'withdrawn', 'expired')) DEFAULT 'active',
  expires_at TEXT NOT NULL,
  surfaced_at TEXT,
  responded_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_status_dedup ON proactive_offers(status, dedup_key);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_status_task ON proactive_offers(status, task_id);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_fingerprint ON proactive_offers(dedup_key, evidence_fingerprint);
CREATE TABLE IF NOT EXISTS proactive_mutes (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('category', 'entity')),
  scope_key TEXT NOT NULL,
  label TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_proactive_mutes_scope ON proactive_mutes(scope_kind, scope_key, revoked_at);
`;
