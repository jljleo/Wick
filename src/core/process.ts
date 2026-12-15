import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

function isProcessMissing(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH';
}

export async function recoverAgentProcess(pid: number, marker: string): Promise<boolean> {
  // A failed identity probe is not evidence that the process stopped.
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (!isProcessMissing(error)) return false;
    try { process.kill(pid, 0); return false; }
    catch (confirmationError) { return isProcessMissing(confirmationError); }
  }

  let command: string;
  try { command = (await exec('ps', ['-p', String(pid), '-o', 'command='], { timeout: 3000 })).stdout; }
  catch {
    // `ps` failing is not proof of exit either; re-probe the pid before locking the session.
    try { process.kill(pid, 0); return false; }
    catch (error) { return isProcessMissing(error); }
  }
  const marked = command.includes(marker);
  if (/Electron Helper/i.test(command)) {
    // Helper command lines can be truncated by the OS, so only our agent flag proves identity.
    // Accept both current `--wick-*` and pre-D2 legacy worker flags for safe post-upgrade recovery.
    if (!marked || !/--(?:wick|goallead)-(?:agent|pi)\b/.test(command)) return false;
  } else if (/pi-(?:(?:control|session)-)?worker\.mjs|--(?:wick|goallead)-pi/i.test(command)) {
    if (!marked) return false;
  } else {
    // A foreign command line without our marker means the OS recycled this PID to an unrelated
    // process: never kill it, and report our old worker as confirmed gone.
    return !marked;
  }

  try { process.kill(pid, 'SIGTERM'); }
  catch (error) { return isProcessMissing(error); }
  await new Promise(resolve => setTimeout(resolve, 300));

  try { process.kill(pid, 0); }
  catch (error) { return isProcessMissing(error); }
  try { process.kill(pid, 'SIGKILL'); }
  catch (error) { return isProcessMissing(error); }
  await new Promise(resolve => setTimeout(resolve, 200));

  try { process.kill(pid, 0); return false; }
  catch (error) { return isProcessMissing(error); }
}
