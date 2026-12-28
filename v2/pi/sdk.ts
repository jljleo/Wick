import { piScope } from './renewal.ts';
import { installOAuthPage } from './oauth-page.ts';
import { join } from 'node:path';
import { PI_AI_VERSION, InMemoryCredentialStore, InMemoryModelsStore, type CredentialStore } from '@earendil-works/pi-ai';
import { checkSessionApi, runtimeModule } from './capabilities.ts';

export async function checkHomeApi() {
  return checkSessionApi(await import('@earendil-works/pi-ai'), await import('@earendil-works/pi-coding-agent'));
}

export const versions = {
  ai: PI_AI_VERSION,
  paths: [import.meta.resolve('@earendil-works/pi-ai'), import.meta.resolve('@earendil-works/pi-coding-agent')],
};

if (process.versions.electron || !process.versions.bun) installOAuthPage(versions.paths[0]!);

// Vendor clients read process-wide options before invoking fetch. Nested and concurrent
// operations must not restore these options while another SDK call is still active.
const removed = new Map<string, string>();
let active = 0;
export async function withPi<T>(action: () => Promise<T>) {
  if (active++ === 0) {
    for (const name of ['OPENAI_ORG_ID', 'OPENAI_PROJECT_ID', 'OPENAI_CUSTOM_HEADERS', 'ANTHROPIC_CUSTOM_HEADERS',
      'OPENAI_LOG', 'ANTHROPIC_LOG', 'GOOGLE_GENAI_USE_VERTEXAI']) {
      const value = process.env[name];
      if (value !== undefined) {
        removed.set(name, value);
        delete process.env[name];
      }
    }
  }
  try { return await piScope.run(true, action); }
  finally {
    if (--active === 0) {
      for (const [name, value] of removed) process.env[name] ??= value;
      removed.clear();
    }
  }
}

const { ModelRuntime } = await runtimeModule(versions.paths[1]!);

export function createRuntime(profile: string, credentials: CredentialStore = new InMemoryCredentialStore()) {
  return ModelRuntime.create({
    authPath: join(profile, 'pi', 'auth.json'), credentials, modelsStore: new InMemoryModelsStore(),
    modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  });
}
