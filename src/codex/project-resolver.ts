import { basename, normalize } from 'node:path';
import { homedir } from 'node:os';
import { UserError } from '../storage/domain.ts';

export function projectPath(value: string) {
  if (!value.startsWith('/') || /[\x00-\x1f]/.test(value)) throw new UserError('请填写项目目录的绝对路径。');
  return normalize(value).replace(/\/$/, '') || '/';
}

export function excludedTarget(text: string, reference: string) {
  if (!reference) return false;
  return text.toLowerCase().split(/[，。！？；,;!?\n]/).some(clause => {
    const index = clause.indexOf(reference.toLowerCase());
    if (index < 0) return false;
    return /(?:别|不要|不用|不需要|不必|无需|不允许|不打算|不许|不能|禁止|不发给|排除|除了|不是|跳过)/u.test(clause.slice(0, index)) ||
      /^\s*(?:项目|会话)?\s*(?:不要|别|禁止)(?:动|碰|打开|发送|处理|修改了)/u.test(clause.slice(index + reference.length));
  });
}

export function localProjectPort(source: string) {
  const port = Number(source.match(/\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})\b/i)?.[1]);
  return port && port <= 65535 ? port : undefined;
}

export function resolveProject(text: string, confirmed: string[], known: string[], clues: string, attached: string[], listeners: string[]) {
  const paths = [...new Set([...confirmed, ...known])].filter(path => path !== homedir() && path !== '/');
  const explicit: string[] = [];
  const instruction = text.replace(/https?:\/\/[^\s，。；]+/gi, ' ');
  const remaining = instruction.replace(/(["'\u0060])(\/[^\n]*?)\1|“(\/[^”\n]+)”/gu, (_, _quote, path, chinese) => {
    explicit.push(path ?? chinese);
    return ' ';
  });
  const prose = remaining.replace(/(?:^|[\s：，(]|在|目录)(\/[^\s，。；、）)”"\u0060]+)/gu,
    (match, path: string) => {
      if (!/^\/(?:api|v\d+)(?:\/|$)/i.test(path) || match.startsWith('目录')) explicit.push(path);
      return ' ';
    });
  let uncertain = /另(?:一)?个项目|其他项目|换个项目/u.test(prose);
  const matches = (source: string) => {
    const tokens = new Set(source.toLowerCase().split(/[^a-z0-9_-]+/));
    return paths.filter(path => {
      const name = basename(path);
      if (tokens.has(name.toLowerCase())) return true;
      if (!/[^\x00-\x7f]/.test(name)) return false;
      const index = source.indexOf(name);
      if (index < 0) return false;
      const prefix = source.slice(0, index);
      const suffix = source.slice(index + name.length);
      if (/(?:^|[^\p{L}\p{N}]|修复|处理|项目|打开|修改|给|在)$/u.test(prefix) &&
        /^(?:$|[^\p{L}\p{N}]|的|项目|里)/u.test(suffix)) return true;
      uncertain = true;
      return false;
    });
  };
  const named = matches(prose);
  const local = listeners.flatMap(cwd => {
    if (!cwd.startsWith('/') || cwd === '/' || cwd === homedir() || /[\x00-\x1f]/.test(cwd)) return [];
    if (paths.includes(cwd)) return [cwd];
    const roots = paths.filter(path => cwd.startsWith(path + '/'));
    return roots.length ? roots : [cwd];
  });
  const hints = explicit.length || attached.length ? [...explicit, ...attached]
    : [...named, ...matches(clues.replace(/https?:\/\/\S+/gi, ' ')), ...local];
  if (!local.length && !explicit.length && !attached.length && localProjectPort(clues)) uncertain = true;
  const candidates = [...new Set(hints.map(projectPath))].filter(path => {
    const name = basename(path);
    if (excludedTarget(instruction, path)) return false;
    if (/^api$/i.test(name) && !explicit.includes(path)) {
      uncertain = true;
      return true;
    }
    return !excludedTarget(prose, name);
  });
  if (named.length && !named.some(path => candidates.includes(path)) && !explicit.length) uncertain = true;
  return {
    hasCandidates: hints.length > 0 || uncertain,
    selected: !uncertain && candidates.length === 1 && confirmed.includes(candidates[0]!) ? candidates[0] : undefined,
    candidates: candidates.filter(path => path.length <= 200).slice(0, 3),
  };
}
