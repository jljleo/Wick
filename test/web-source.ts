import { readFile } from 'node:fs/promises';

export async function readWebSource(url: URL): Promise<string> {
  let source = await readFile(url, 'utf8');
  for (const name of ['agent-conversations', 'workspace']) {
    const importPattern = new RegExp("^import\\s+\\{[^}]+\\}\\s+from\\s+'\\/" + name + "\\.js';\\s*$", 'm');
    if (!importPattern.test(source)) continue;
    const module = await readFile(new URL('../web/' + name + '.js', import.meta.url), 'utf8');
    source = source.replace(importPattern, () => module.replace(/^export\s+/gm, ''));
  }
  return source;
}
