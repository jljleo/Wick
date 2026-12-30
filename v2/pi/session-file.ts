import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Publication } from '../core/home-protocol.ts';

export function sessionFile(root: string, home: string) {
  if (!lstatSync(root).isDirectory()) throw new Error('recovery');
  const files = readdirSync(root).filter(name => name.endsWith('_' + home + '.jsonl'));
  if (!files.length) return;
  const name = files[0];
  if (!name || files.length !== 1) throw new Error('recovery');
  const path = join(root, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('recovery');
  return path;
}

export function readSessionTail(root: string, home: string, minBytes: number, errorCode: 'storage' | 'recovery') {
  const path = sessionFile(root, home);
  if (!path) throw new Error(errorCode);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = fstatSync(fd);
    if (size === 0) throw new Error(errorCode);
    const len = Math.min(size, minBytes);
    const bytes = Buffer.alloc(len);
    if (readSync(fd, bytes, 0, len, size - len) !== len || bytes.at(-1) !== 10) throw new Error(errorCode);
    const rawLines = bytes.toString('utf8').slice(0, -1).split('\n');
    const truncatedHead = len < size;
    return { lines: truncatedHead ? rawLines.slice(1) : rawLines, truncatedHead };
  } finally { closeSync(fd); }
}

export function assistantText(content: unknown) {
  if (!Array.isArray(content)) return '';
  return content.filter((c): c is { type: 'text'; text: string } =>
    typeof c === 'object' && c !== null && c.type === 'text' && typeof c.text === 'string').map(c => c.text).join('');
}

export function confirmLastDiskAnswer(root: string, home: string, answer: Pick<Publication, 'entry' | 'text'>) {
  const { lines, truncatedHead } = readSessionTail(root, home, Buffer.byteLength(JSON.stringify(answer.text)) + 64 * 1024, 'storage');
  if (lines.length < (truncatedHead ? 1 : 2)) throw new Error('storage');
  const tail = JSON.parse(lines.at(-1)!);
  const entry = tail.type === 'compaction' && tail.parentId === answer.entry ? JSON.parse(lines.at(-2)!) : tail;
  const m = entry.message;
  if (entry.type === 'message' && entry.id === answer.entry && m?.role === 'assistant' &&
      m.stopReason === 'stop' && Array.isArray(m.content) && m.content.length === 1 &&
      m.content[0]?.type === 'text' && typeof m.content[0].text === 'string' &&
      m.content[0].text.trim() === answer.text) return;
  throw new Error('storage');
}
