import { isCaution } from '../shared/brief.ts';

export const SPOKEN_SUMMARY_FALLBACK = '结果已整理好，可在灵动岛或工作台查看';
const MAX_SUMMARY_LENGTH = 120;
const SENTENCE_RE = /[^。！？.!?]+[。！？.!?]+|[^。！？.!?]+$/g;
const CLAUSE_BOUNDARIES = ['，', ',', '、', '；', ';', '：', ':', ' '];

function stripMarkdown(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, '\n');
  text = text.replace(/```[\s\S]*?```/g, ' ').replace(/~~~[\s\S]*?~~~/g, ' ');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/<(?:https?:\/\/|mailto:)[^>]*>/g, ' ');
  text = text.replace(/https?:\/\/[^\s<>)\]]+/g, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/`+([^`]*)`+/g, '$1');
  const lines = text.split('\n').filter(line => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (/^\|.*\|$/.test(trimmed)) return false;
    if (/^[-:| ]{3,}$/.test(trimmed)) return false;
    return true;
  });
  text = lines.join('\n');
  text = text.replace(/^[ \t]*(?:#{1,6}[ \t]*|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '');
  text = text.replace(/[*_~]+/g, '');
  text = text.replace(/[\[\]]/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

function truncateSummary(text: string): string {
  if (text.length <= MAX_SUMMARY_LENGTH) return text;
  const window = text.slice(0, MAX_SUMMARY_LENGTH);
  let boundary = -1;
  for (const marker of CLAUSE_BOUNDARIES) boundary = Math.max(boundary, window.lastIndexOf(marker));
  if (boundary >= 40) return `${window.slice(0, boundary).trimEnd()}…`;
  return `${window.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

export function extractSpokenSummary(markdown: string): string {
  const clean = stripMarkdown(markdown);
  if (!/[\p{L}\p{N}]/u.test(clean)) return SPOKEN_SUMMARY_FALLBACK;
  const sentences = clean.match(SENTENCE_RE)?.map(sentence => sentence.trim()).filter(Boolean) ?? [];
  if (sentences.length === 0) return SPOKEN_SUMMARY_FALLBACK;
  if (markdown.startsWith('Codex 本轮已结束。\n') || markdown.startsWith('Codex 自报「')) {
    const lines = markdown.split('\n').map(stripMarkdown);
    const report = lines.some(line => line.startsWith('Codex 自报')) ? 'Codex 自报已收录。' : '';
    const checks = lines.find(line => line.startsWith('我核对了记录，'))?.split('，', 2)[1];
    const gaps = lines.filter(line => isCaution(line) || /还需验证|待决定|补查/.test(line));
    if (gaps.length) return truncateSummary(report + (checks && checks.length < 24 ? checks.replace(/。?$/, '。') : '') + gaps.join(''));
  }
  let summary = sentences[0] ?? '';
  const warnings = sentences.filter(sentence => /未(?:核实|验证|确认|测试|能|通过|覆盖|执行)|失败|尚未|还没|没有.{0,8}(?:验证|测试|记录|证据)|需要(?:你|您|确认|审批)|排入下一轮|(?:修改|改动|更改|删除)了.{0,8}(?:接口|API|数据库)/iu.test(sentence));
  if (warnings.length >= 2) return truncateSummary(warnings.slice(0, 2).join(''));
  const caveat = warnings[0] === summary ? undefined : warnings[0];
  if (caveat && summary.length + caveat.length > MAX_SUMMARY_LENGTH) return truncateSummary(caveat);
  const second = caveat ?? sentences[1];
  if (second && (caveat || summary.length < 60) && summary.length + second.length <= MAX_SUMMARY_LENGTH) {
    summary = `${summary}${second}`;
  }
  return truncateSummary(summary);
}
