import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { CodexEnvironment } from './codex-contract.ts';
import { connectAppServer } from './codex-app-server.ts';

export interface CodexConnection {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  startSession(cwd: string): Promise<unknown>;
  sendTurn(params: { threadId: string; expectedTurnId?: string; input: unknown[] }): Promise<unknown>;
  respondApproval(id: string | number, result: unknown): void;
  close(): Promise<void>;
}

export interface CodexPort {
  knownProjects?(port?: number): Promise<{ paths: string[]; listeners: string[] }>;
  connect?(onEvent: (message: unknown) => void, onDisconnect: () => void): CodexConnection;
  openDesktop?(url: string): Promise<void>;
  openTerminal?(command: string): Promise<void>;
  probeEnvironment(): Promise<CodexEnvironment>;
}

const run = promisify(execFile);
export function createCodexPort(): CodexPort {
  const options = { timeout: 4000, maxBuffer: 16384, cwd: homedir(),
    env: { ...process.env, PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin',
          '/Applications/Codex.app/Contents/Resources'].filter(Boolean).join(':') } };
  return {
    async knownProjects(port) {
      const config = await readFile((process.env.CODEX_HOME || homedir() + '/.codex') + '/config.toml', 'utf8')
        .catch(() => '');
      // Only project table names are hints. Never import Codex trust settings.
      const paths = Array.from(config.matchAll(/^\s*\[projects\.(["'])(\/[^"'\r\n]+)\1\]\s*$/gm), match => match[2]!);
      const listeners: string[] = [];
      if (port) {
        const pids = await run('/usr/sbin/lsof', ['-nP','-t','-iTCP:' + port,'-sTCP:LISTEN'], options)
          .then(({ stdout }) => stdout.trim().split(/\s+/).filter(id => /^\d+$/.test(id)), () => []);
        if (pids.length) {
          const cwd = await run('/usr/sbin/lsof', ['-a','-p',pids.join(','),'-d','cwd','-Fn'], options)
            .then(({ stdout }) => stdout, () => '');
          for (const match of cwd.matchAll(/^n(\/.*)$/gm)) listeners.push(match[1]!);
        }
      }
      return { paths, listeners };
    },
    connect: (event, disconnected) => connectAppServer(options.env, event, disconnected),
    async openDesktop(url) { await run('/usr/bin/open', ['-a', 'Codex', url], options); },
    async openTerminal(command) {
      await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Terminal"',
        '-e', 'activate', '-e', 'do script (item 1 of argv)', '-e', 'end tell', '-e', 'end run', command], options);
    },
    async probeEnvironment() {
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
