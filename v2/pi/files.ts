import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';

export async function modelFolder(profile: string) {
  const folder = join(profile, 'pi');
  for (const path of [folder, join(folder, 'connections')]) {
    await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw new Error('storage'); });
    if (!(await lstat(path)).isDirectory()) throw new Error('storage');
  }
  return folder;
}

export async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> {
  let raw;
  try {
    if (!(await lstat(path)).isFile()) throw new Error('storage');
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('storage');
  }
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new Error('corrupt');
  }
}

export async function saveJson(path: string, value: unknown) {
  const temporary = path + '.' + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } catch {
    await unlink(temporary).catch(() => {});
    throw new Error('storage');
  }
}
