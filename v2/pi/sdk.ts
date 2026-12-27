import { installOAuthPage } from './oauth-page.ts';
import { join } from 'node:path';
import { PI_AI_VERSION, InMemoryCredentialStore, InMemoryModelsStore, type CredentialStore } from '@earendil-works/pi-ai';
import { ModelRuntime, VERSION } from '@earendil-works/pi-coding-agent';

export const versions = {
  ai: PI_AI_VERSION, agent: VERSION,
  paths: [import.meta.resolve('@earendil-works/pi-ai'), import.meta.resolve('@earendil-works/pi-coding-agent')],
};

installOAuthPage(versions.paths[0]!);

export function createRuntime(profile: string, credentials: CredentialStore = new InMemoryCredentialStore()) {
  // Vendor clients add these headers and can log them before Pi calls fetch.
  for (const name of ['OPENAI_ORG_ID', 'OPENAI_PROJECT_ID', 'OPENAI_CUSTOM_HEADERS', 'ANTHROPIC_CUSTOM_HEADERS',
    'OPENAI_LOG', 'ANTHROPIC_LOG', 'GOOGLE_GENAI_USE_VERTEXAI']) delete process.env[name];
  return ModelRuntime.create({
    authPath: join(profile, 'pi', 'auth.json'), credentials, modelsStore: new InMemoryModelsStore(),
    modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  });
}
