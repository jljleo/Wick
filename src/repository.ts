import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, realpath, stat, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { UserError } from './domain.ts';

export const exec = promisify(execFile);
export async function git(path: string, args: string[]) {
  return (await exec('git', ['-C', path, ...args], { maxBuffer: 8 * 1024 * 1024, timeout: 15000 })).stdout;
}
export async function localDirectory(path: string) {
  const canonical = await realpath(path).catch(() => { throw new UserError('目录不存在。'); });
  if (!(await stat(canonical)).isDirectory()) throw new UserError('请选择仓库目录。');
  return canonical;
}
export async function repository(path: string) {
  const canonical=await localDirectory(path);
  const top = (await git(canonical, ['rev-parse', '--show-toplevel']).catch(() => { throw new UserError('请选择已初始化的 Git 仓库。'); })).trim();
  if (await realpath(top) !== canonical) throw new UserError('请选择 Git 仓库的根目录。');
  return canonical;
}
function sensitive(path: string) {
  const normalized = path.replaceAll('\\', '/');
  return normalized.split('/').some(part => /^(\.env($|\.)|\.git$|\.ssh$|\.aws$|auth\.json$|credentials($|\.)|secrets?($|\.)|\.npmrc$|\.pypirc$|\.netrc$|_netrc$|\.git-credentials$|\.yarnrc(\.yml)?$|\.dockercfg$|\.terraformrc$|terraform\.rc$)/i.test(part))
    || /(^|\/)\.docker\/config\.json$/i.test(normalized)
    || /(^|\/)\.config\/gh\/hosts\.yml$/i.test(normalized)
    || /\.(pem|key|p12|pfx)$/i.test(normalized);
}
export async function safeFile(root: string, path: string) {
  if (isAbsolute(path) || sensitive(path)) throw new UserError('该来源路径不可读取。');
  const canonicalRoot = await realpath(root);
  const target = await realpath(resolve(canonicalRoot, path));
  const rel = relative(canonicalRoot, target);
  if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel) || sensitive(rel)) throw new UserError('来源必须位于仓库内。');
  const info = await stat(target);
  if (!info.isFile()) throw new UserError('来源不是文件。');
  return { path: target, size: info.size };
}
// Non-Git workspaces use this bounded content baseline for analysis, coding approval, and diff; Git workspaces keep their Git checks.
export async function localFiles(path:string,signal?:AbortSignal){
  const root=await localDirectory(path),files:string[]=[];
  async function walk(dir:string){
    signal?.throwIfAborted();
    for(const item of (await readdir(resolve(root,dir),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const name=dir?dir+'/'+item.name:item.name;
      if(sensitive(name)||['node_modules','dist','build','.cache'].includes(item.name))continue;
      if(item.isSymbolicLink())throw new UserError('本地目录包含符号链接，请在 Git 仓库中分析或先移除链接。');
      if(item.isDirectory()){await walk(name);continue;}
      if(!item.isFile())continue;
      if(files.length>=3000)throw new UserError('本地分析文件超过 3000 个，请缩小项目范围。');
      const file=await safeFile(root,name);
      if(file.size>4*1024*1024)throw new UserError('本地分析文件过大：'+name);
      files.push(name);
    }
  }
  await walk('');return files;
}
