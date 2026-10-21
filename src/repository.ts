import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, realpath, stat, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { UserError } from './domain.ts';
import type { AgentResult, Evidence, Project } from './domain.ts';

export const exec = promisify(execFile);
export function hash(text: string | Buffer) { return createHash('sha256').update(text).digest('hex'); }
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
export type GitWorkingState = {
  path:string;commonDir:string;branch:string|null;head:string;detached:boolean;
  changedFiles:number;modified:number;deleted:number;renamed:number;untracked:number;
  snapshot:string;checkedAt:string;
};
export async function gitCommonDir(path:string) {
  const canonical=await repository(path);
  const raw=(await git(canonical,['rev-parse','--path-format=absolute','--git-common-dir'])).trim();
  return realpath(raw);
}
export async function gitState(path:string):Promise<GitWorkingState> {
  const canonical=await repository(path);
  const [commonDir,branch,head,porcelain,digest]=await Promise.all([
    gitCommonDir(canonical),
    git(canonical,['symbolic-ref','--quiet','--short','HEAD']).then(x=>x.trim(),()=>null),
    git(canonical,['rev-parse','HEAD']).then(x=>x.trim(),()=> 'unborn'),
    git(canonical,['status','--porcelain=v1','-z','--untracked-files=all']),
    snapshot(canonical),
  ]);
  let changedFiles=0,modified=0,deleted=0,renamed=0,untracked=0;
  const entries=porcelain.split('\0');
  for(let i=0;i<entries.length;){
    const entry=entries[i++];
    if(!entry)continue;
    const status=entry.slice(0,2);
    changedFiles++;
    if(status==='??')untracked++;
    else if(status.includes('R')||status.includes('C')){renamed++;i++;} // -z includes the original path as an extra NUL field
    else if(status.includes('D'))deleted++;
    else modified++;
  }
  return {path:canonical,commonDir,branch,head,detached:branch===null,changedFiles,modified,deleted,renamed,untracked,snapshot:digest,checkedAt:new Date().toISOString()};
}

export async function snapshot(path: string) {
  const head = await git(path, ['rev-parse', 'HEAD']).catch(() => 'unborn');
  const status = await git(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).catch(async error=>{
    if(await lstat(resolve(path,'.git')).then(()=>true,()=>false))throw error;
    return null;
  });
  if(status===null)return localSnapshot(path);
  const diff = await git(path, ['diff', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD']).catch(() => git(path, ['diff', '--no-ext-diff', '--no-textconv', '--binary']));
  const staged = await git(path, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary']);
  const untracked = await git(path, ['ls-files', '--others', '--exclude-standard', '-z']);
  const files: string[] = [];
  for (const name of untracked.split('\0').filter(Boolean).sort()) {
    if (files.length > 3000) throw new UserError('未跟踪文件超过 3000 个。请先完善 .gitignore。');
    const target = await safeFile(path, name);
    if (target.size > 4 * 1024 * 1024) throw new UserError(`未跟踪文件 ${name} 过大，请先提交或忽略。`);
    files.push(`${name}:${hash(await readFile(target.path))}`);
  }
  return hash([head, status, diff, staged, ...files].join('\n'));
}
export async function currentDiff(path: string) {
  const tracked = await git(path, ['diff', '--no-ext-diff', '--no-textconv', 'HEAD']).catch(() => git(path, ['diff', '--no-ext-diff']));
  const staged = tracked || await git(path, ['diff', '--cached', '--no-ext-diff']);
  const names = (await git(path, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  const additions: string[] = [];
  for (const name of names.slice(0, 60)) {
    const file = await safeFile(path, name);
    const text = file.size <= 200000 ? await readFile(file.path, 'utf8') : '[文件过大，仅记录名称]';
    additions.push(`\n--- untracked: ${name}\n${text}`);
  }
  return (staged + additions.join('\n')).slice(0, 250000);
}
function sensitive(path: string) {
  return path.split(/[\\/]/).some(part => /^(\.env($|\.)|\.git$|\.ssh$|\.aws$|auth\.json$|credentials($|\.)|secrets?($|\.))/i.test(part))
    || /\.(pem|key|p12|pfx)$/i.test(path);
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
export async function safeRepositoryPath(root: string, requested: string, allowMissing = false) {
  const canonicalRoot = await realpath(root);
  const target = resolve(canonicalRoot, requested);
  const rel = relative(canonicalRoot, target);
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel) || sensitive(rel)) throw new UserError('路径必须是仓库内的普通文件。');
  let cursor = canonicalRoot;
  const parts = rel.split(sep);
  for (const [index, part] of parts.entries()) {
    cursor = resolve(cursor, part);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink()) throw new UserError('不能通过符号链接操作仓库文件。');
      if (index < parts.length - 1 && !info.isDirectory()) throw new UserError('路径上级必须是仓库目录。');
      if (index === parts.length - 1 && !info.isFile()) throw new UserError('路径必须指向仓库普通文件。');
    } catch (error) {
      if (!allowMissing || !(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
      if (index < parts.length - 1) throw new UserError('目标目录不存在。');
    }
  }
  return target;
}
export async function safeRepositoryDir(root: string, requested: string) {
  const canonicalRoot = await realpath(root);
  const target = resolve(canonicalRoot, requested);
  const rel = relative(canonicalRoot, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || sensitive(rel)) throw new UserError('路径必须是仓库内的目录。');
  if (!rel) return canonicalRoot;
  let cursor = canonicalRoot;
  for (const part of rel.split(sep)) {
    cursor = resolve(cursor, part);
    const info = await lstat(cursor).catch(() => null);
    if (!info) continue;
    if (info.isSymbolicLink()) throw new UserError('不能通过符号链接操作仓库目录。');
    if (!info.isDirectory()) throw new UserError('路径上级必须是仓库目录。');
  }
  return target;
}
export async function source(project: Project, path: string, startLine: number, endLine: number) {
  const doc = project.documents.find(d => path === `document:${d.id}`);
  const conversation = project.messages.find(m => m.role === 'user' && path === `conversation:${m.id}`);
  let text: string;
  if (doc) text = doc.text;
  else if (conversation) text = conversation.text;
  else {
    const file = await safeFile(project.path, path);
    if (file.size > 1024 * 1024) throw new UserError('来源文件超过 1 MB。');
    text = await readFile(file.path, 'utf8');
  }
  if (endLine < startLine || endLine - startLine > 300) throw new UserError('来源行号范围无效。');
  return text.split('\n').slice(startLine - 1, endLine).map((line, i) => ({ number: startLine + i, text: line }));
}
export async function verifyEvidence(project: Project, result: AgentResult, revision: string): Promise<Evidence[]> {
  return Promise.all(result.evidence.map(async item => {
    try {
      const lines = await source(project, item.path, item.startLine, item.endLine);
      const found = lines.map(l => l.text).join('\n');
      const verified = found.includes(item.quote.trim());
      return { ...item, snapshot: revision, verification: verified ? 'verified' : 'unverified',
        reason: verified ? '已核对引用行与原文' : '引用与当前原文不匹配' } satisfies Evidence;
    } catch {
      return { ...item, snapshot: revision, verification: 'unverified', reason: '来源不存在、不可读取或行号无效' } satisfies Evidence;
    }
  }));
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
export async function localSnapshot(path:string){
  const files=await localFiles(path),contents:string[]=[];
  for(const name of files){const file=await safeFile(path,name);contents.push(name+':'+hash(await readFile(file.path)));}
  return hash(contents.join('\n'));
}
