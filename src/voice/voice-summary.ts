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
  if (!/\p{L}/u.test(clean)) return SPOKEN_SUMMARY_FALLBACK;
  const sentences = clean.match(SENTENCE_RE)?.map(sentence => sentence.trim()).filter(Boolean) ?? [];
  if (sentences.length === 0) return SPOKEN_SUMMARY_FALLBACK;
  let summary = sentences[0] ?? '';
  const second = sentences[1];
  if (second && summary.length < 60 && summary.length + second.length <= MAX_SUMMARY_LENGTH) {
    summary = `${summary}${second}`;
  }
  return truncateSummary(summary);
}
