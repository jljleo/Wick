import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PROFILE_DATA_FILES = [
  join('data', 'tasks.sqlite'),
  join('data', 'pi', 'settings.json'),
  join('data', 'pi', 'auth.json'),
  join('data', 'window-state.json'),
  join('data', 'bridge.json'),
] as const;

/** Return true when a userData directory holds persisted WALLA/GoalLead user data. */
export function hasProfileData(directory: string): boolean {
  return PROFILE_DATA_FILES.some(relativePath => existsSync(join(directory, relativePath)));
}

/**
 * Select the legacy GoalLead profile directory when upgrading users already have
 * persisted data there and the new WALLA directory contains no data yet.
 */
export function resolveLegacyUserDataDir(appDataDir: string): string | null {
  const legacyDir = join(appDataDir, 'GoalLead');
  const wallaDir = join(appDataDir, 'WALLA');
  if (hasProfileData(legacyDir) && !hasProfileData(wallaDir)) return legacyDir;
  return null;
}
