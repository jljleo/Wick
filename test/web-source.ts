import { readFile } from 'node:fs/promises';

export async function readWebSource(url: URL): Promise<string> {
  const source = await readFile(url, 'utf8');
  const importPattern = /^import\s+\{[^}]+\}\s+from\s+'\/agent-conversations.js';\s*$/m;
  if (!importPattern.test(source)) return source;
  const module = await readFile(new URL('../web/agent-conversations.js', import.meta.url), 'utf8');
  return source.replace(importPattern, module.replace(/^export\s+/gm, ''));
}
