import { basename, normalize } from 'node:path';
import { UserError } from '../storage/domain.ts';

export function projectPath(value: string) {
  if (!value.startsWith('/') || /[\x00-\x1f]/.test(value)) throw new UserError('请填写项目目录的绝对路径。');
  return normalize(value).replace(/\/$/, '') || '/';
}

export function resolveProject(text: string, confirmed: string[], known: string[], clues: string, attached: string[], listeners: string[]) {
  const paths = [...new Set([...confirmed, ...known])];
  const explicit: string[] = [];
  const remaining = text.replace(/(["'\u0060])(\/[^\n]*?)\1|“(\/[^”\n]+)”/gu, (_, _quote, path, chinese) => {
    explicit.push(path ?? chinese);
    return ' ';
  });
  for (const match of remaining.matchAll(/(?:^|[\s：，(]|在|目录)(\/[^\s，。；、）)”"\u0060]+)/gu)) {
    explicit.push(match[1]!);
  }
  const matches = (source: string) => {
    const tokens = new Set(source.toLowerCase().split(/[^a-z0-9_-]+/));
    return paths.filter(path => {
      const name = basename(path);
      return name && (tokens.has(name.toLowerCase()) || (/[^\x00-\x7f]/.test(name) && source.includes(name)));
    });
  };
  const named = matches(text);
  const local = listeners.flatMap(cwd => {
    if (!cwd.startsWith('/') || cwd === '/' || /[\x00-\x1f]/.test(cwd)) return [];
    const roots = paths.filter(path => cwd === path || cwd.startsWith(path + '/'));
    return roots.length ? roots : [cwd];
  });
  const candidates = [...new Set((explicit.length || attached.length ? [...explicit, ...attached]
    : [...named, ...matches(clues), ...local]).map(projectPath))];
  return {
    hasCandidates: candidates.length > 0,
    selected: candidates.length === 1 && confirmed.includes(candidates[0]!) ? candidates[0] : undefined,
    candidates: candidates.filter(path => path.length <= 200).slice(0, 3),
  };
}
