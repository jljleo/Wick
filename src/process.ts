import { exec } from './repository.ts';

export async function recoverAgentProcess(pid: number, marker: string): Promise<boolean> {
  try {
    process.kill(pid, 0);
    const command = (await exec('ps', ['-p', String(pid), '-o', 'command='], { timeout: 3000 })).stdout;
    if (!command.includes(marker) || !/pi-worker\.mjs|--codelead-pi/i.test(command)) return false;
    process.kill(pid, 'SIGTERM');
    await new Promise(resolve => setTimeout(resolve, 300));
    try { process.kill(pid, 0); process.kill(pid, 'SIGKILL'); } catch { return true; }
    await new Promise(resolve => setTimeout(resolve, 200));
    try { process.kill(pid, 0); return false; } catch { return true; }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') {
      try { process.kill(pid, 0); return false; }
      catch (groupError) { return !!groupError && typeof groupError === 'object' && 'code' in groupError && groupError.code === 'ESRCH'; }
    }
    return false;
  }
}
