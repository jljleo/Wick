import type { LocalFileCapability } from '../local/local-file-capability.ts';
import { execFile } from 'node:child_process';
import { SEATBELT_BINARY, sandboxStringLiteral } from '../local/seatbelt-profile.ts';
import { readFile, realpath, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { CodexEnvironment } from './codex-contract.ts';
import { connectAppServer } from './codex-app-server.ts';

export interface CodexConnection {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  startSession(cwd?: string): Promise<unknown>;
  sendTurn(params: { threadId: string; clientUserMessageId?: string; expectedTurnId?: string; input: unknown[] }): Promise<unknown>;
  rejectRequest(id: string | number): void;
  respondApproval(id: string | number, result: unknown): void;
  close(): Promise<void>;
}

export interface CodexPort {
  inspectProjectReadOnly?(projectPath: string): Promise<{ changedFiles: string[]; interfaceUnchanged: boolean } | null>;
  knownProjects?(port?: number): Promise<{ paths: string[]; listeners: string[] }>;
  connect?(onEvent: (message: unknown) => void, onDisconnect: () => void): CodexConnection;
  openDesktop?(url: string): Promise<void>;
  openTerminal?(command: string): Promise<void>;
  probeEnvironment(): Promise<CodexEnvironment>;
}

const run = promisify(execFile);
export function createCodexPort(local: LocalFileCapability): CodexPort {
  const options = { timeout: 4000, maxBuffer: 16384, cwd: homedir(),
    env: { ...process.env, PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin',
          '/Applications/Codex.app/Contents/Resources'].filter(Boolean).join(':') } };
  return {
    async inspectProjectReadOnly(projectPath) {
      const authorize = async () => {
        const canonical = await local.assertRevealable({ path: projectPath });
        local.guard.assertGrantableRoot(canonical); // External sessions never own Wick task artifacts.
        if (canonical !== projectPath) throw new Error('项目目录不在只读核查范围内');
      };
      await authorize();
      // Only canonical repository roots. A .git pointer can redirect reads outside the grant.
      if (!projectPath.startsWith('/') || projectPath === '/' || await realpath(projectPath) !== projectPath ||
          !(await lstat(projectPath+'/.git')).isDirectory()) throw new Error('项目目录不在只读核查范围内');
      const profile = `(version 1)(allow default)(deny file-write* process-fork network*)
        (allow file-write-data (literal "/dev/null"))(deny file-read-data)(allow file-read-data (literal "/") (subpath "/usr") (subpath "/System/Library")
          (subpath "/Library/Developer") (literal "/dev/null") (subpath ${sandboxStringLiteral(projectPath)}))
        (deny file-read-data (regex #"/[.][eE][nN][vV]([./]|$)"))`;
      const git = async (...args: string[]) => {
        await authorize();
        const { stdout } = await run(SEATBELT_BINARY, ['-p', profile, '/Library/Developer/CommandLineTools/usr/bin/git',
          '--no-optional-locks', '--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
          '-c', 'core.worktree='+projectPath, ...args], {
          cwd: projectPath, timeout: 4000, maxBuffer: 512 * 1024,
          env: { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
            GIT_DIR: projectPath+'/.git', GIT_WORK_TREE: projectPath, GIT_NO_LAZY_FETCH: '1' },
        });
        const files = stdout.split('\0').filter(Boolean);
        for (const file of files) local.guard.assertNotHardBlocked(projectPath+'/'+file);
        return files;
      };
      const tracked = await git('ls-files', '-z', '--');
      const changedFiles = await git('diff', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--ignore-submodules=all', '--name-only', '-z', 'HEAD', '--');
      changedFiles.push(...await git('ls-files', '--others', '--exclude-standard', '-z', '--'));
      await authorize();
      // Only attest to a named interface file set when the entire diff is presentation-only.
      const interfaceUnchanged = tracked.some(file => /(^|\/)(api|interfaces?|openapi)([./]|$)/i.test(file))
        && changedFiles.length > 0 && changedFiles.every(file => /\.(css|scss|less)$/i.test(file));
      return { changedFiles, interfaceUnchanged };
    },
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
          for (const match of cwd.matchAll(/^n(\/.*)$/gm)) {
            const directory = match[1]!;
            listeners.push(directory);
            if (directory !== homedir() && await lstat(directory + '/.git').catch(() => null)) paths.push(directory);
          }
        }
      }
      return { paths, listeners };
    },
    connect: (event, disconnected) => connectAppServer(options.env, event, disconnected),
    async openDesktop(url) { await run('/usr/bin/open', ['-b', 'com.openai.codex', url], options); },
    async openTerminal(command) {
      await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Terminal"',
        '-e', 'do script (item 1 of argv)', '-e', 'activate', '-e', 'end tell', '-e', 'end run', command], options);
    },
    async probeEnvironment() {
      const desktopInstalled = await run('/usr/bin/osascript', ['-e', 'use framework "AppKit"', '-e',
        `return (current application's NSWorkspace's sharedWorkspace()'s URLForApplicationWithBundleIdentifier:"com.openai.codex") is not missing value`,
      ], options).then(({ stdout }) => stdout.trim() === 'true', () => false);
      const version = await run('codex', ['--version'], options)
        .then(({ stdout }) => /^codex-cli (\d+\.\d+\.\d+[\w.-]*)/m.exec(stdout)?.[1] ?? null, () => null);
      const loggedIn = version !== null && await run('codex', ['login', 'status'], options)
        .then(() => true, () => false);
      return { version, loggedIn, desktopInstalled };
    },
  };
}
