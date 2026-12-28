import { join } from 'node:path';
import { sameModel, selection, type ModelStatus, type Selection } from '../core/model.ts';
import { openDirectory } from '../pi/catalog.ts';
import { modelFolder, readJson, saveJson } from '../pi/files.ts';
import { newOpenCodeSession } from '../pi/inference.ts';

export async function openModels(profile: string) {
  const folder = await modelFolder(profile);
  const file = join(folder, 'selection.json');
  const directory = await openDirectory(profile, folder);
  const homeSessions = new Map<string, { version: string; sessionId: string }>();
  let current = await readJson(file, selection.nullable()) ?? null;
  let notice: 'adjusted' | undefined;

  function homeSessionId(id: string, version: string) {
    const previous = homeSessions.get(id);
    if (previous?.version === version) return previous.sessionId;
    const sessionId = newOpenCodeSession(id);
    if (sessionId) homeSessions.set(id, { version, sessionId });
    return sessionId;
  }

  function snapshot() {
    const providers = directory.providers();
    const provider = providers.find(p => p.id === current?.providerId);
    const status: ModelStatus = !current ? 'setup'
      : !provider?.method || provider.issue === 'reconnect' ? 'reconnect'
      : provider.models.some(m => m.id === current?.modelId) ? 'ready' : 'unavailable';
    return { selection: current, status, providers, notice };
  }

  async function verify() {
    const disk = await readJson(file, selection.nullable()) ?? null;
    if (JSON.stringify(disk) !== JSON.stringify(current)) throw new Error('storage');
  }

  async function save(next: Selection | null) {
    await verify();
    await saveJson(file, next);
    current = next;
    notice = undefined;
  }

  async function reconcile() {
    if (!current || snapshot().status !== 'ready') return;
    const fixed = directory.normalize(current);
    if (fixed.thinkingLevel !== current.thinkingLevel) {
      await save(fixed);
      notice = 'adjusted';
    }
  }

  async function select(wanted: Selection) {
    const choice = sameModel(current, wanted) && !wanted.thinkingLevel ? current! : wanted;
    const next = directory.normalize(choice);
    if (wanted.thinkingLevel && wanted.thinkingLevel !== next.thinkingLevel) throw new Error('unavailable');
    await save(next);
  }

  await reconcile();
  return { snapshot, select, directory, homeSessionId, reconcile, verify, clear: () => save(null) };
}
