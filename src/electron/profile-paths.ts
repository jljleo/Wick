import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PROFILE_DATA_FILES = [
  join('data', 'tasks.sqlite'),
  join('data', 'pi', 'settings.json'),
  join('data', 'pi', 'auth.json'),
  join('data', 'window-state.json'),
  join('data', 'bridge.json'),
] as const;

/** Return true when a userData directory holds persisted Wick/WALLA/GoalLead user data. */
export function hasProfileData(directory: string): boolean {
  return PROFILE_DATA_FILES.some(relativePath => existsSync(join(directory, relativePath)));
}

/**
 * Three-tier in-place profile fallback (`Wick ← WALLA ← GoalLead`): when `Wick`
 * has no persisted data yet, keep using the newest legacy profile (`WALLA`, then
 * `GoalLead`) in place without copying or deleting user files.
 */
export function resolveLegacyUserDataDir(appDataDir: string): string | null {
  if (hasProfileData(join(appDataDir, 'Wick'))) return null;
  for (const legacyName of ['WALLA', 'GoalLead'] as const) {
    const candidate = join(appDataDir, legacyName);
    if (hasProfileData(candidate)) return candidate;
  }
  return null;
}
