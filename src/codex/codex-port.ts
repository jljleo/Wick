import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { CodexEnvironment } from './codex-contract.ts';

export interface CodexPort {
  probeEnvironment(): Promise<CodexEnvironment>;
}

const run = promisify(execFile);
export function createCodexPort(): CodexPort {
  return {
    async probeEnvironment() {
      const options = { timeout: 4000, maxBuffer: 16384, cwd: homedir(),
        env: { ...process.env, PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin',
          '/Applications/Codex.app/Contents/Resources'].filter(Boolean).join(':') } };
      const desktopInstalled = await Promise.any(['/Applications', homedir() + '/Applications']
        .map(dir => access(dir + '/Codex.app'))).then(() => true, () => false);
      const version = await run('codex', ['--version'], options)
        .then(({ stdout }) => /^codex-cli (\d+\.\d+\.\d+[\w.-]*)/m.exec(stdout)?.[1] ?? null, () => null);
      const loggedIn = version !== null && await run('codex', ['login', 'status'], options)
        .then(() => true, () => false);
      return { version, loggedIn, desktopInstalled };
    },
  };
}
