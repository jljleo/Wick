import { currentResult, executionDetail, isCaution, omittedCaution, pendingCheck } from '../../shared/brief.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';

function plainSummary(text: string): string {
  return text.replace(/```[^\n]*\n?/g, ' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-|: ]{3,}\s*$/gm, ' ').replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|~~|__|\x60)([^\n]+?)\1/g, '$2').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
}

const heading = /^(#{1,6})[ \t]+([^\n]+)$/;

function reportLead(sections: string[]) {
  const verdict = sections.findIndex(section => heading.test(section) && /^结论(?:[：:\s]|$)/.test(plainSummary(section)));
  const start = Math.max(0, verdict);
  let end = start;
  while (end + 1 < sections.length && heading.test(sections[end]!)) {
    const next = sections[end + 1]!;
    if (next.startsWith('|') || (heading.test(next) && pendingCheck.test(next))) break;
    end++;
  }
  return { start, end };
}

function verificationNote(sections: string[], lead: ReturnType<typeof reportLead>) {
  let pendingDepth = 0;
  const notes = sections.filter((section, index) => {
    const match = heading.exec(section);
    if (match && (!pendingDepth || match[1]!.length <= pendingDepth)) {
      pendingDepth = pendingCheck.test(match[2]!) ? match[1]!.length : 0;
    }
    return (index < lead.start || index > lead.end) && (pendingDepth > 0 || isCaution(section));
  });
  const text = notes.map(note => plainSummary(note.replace(/\n[-*+] /g, ' · '))).join(' · ');
  if (text.length <= 120 && !executionDetail(text)) return text;
  return omittedCaution(notes.join('\n'), '') || '还有待核实的内容，详见完整报告。';
}

function comparison(block: string) {
  const lines = block.split('\n');
  if (lines.length < 4 || lines.length > 5 || !lines.every(line => line.startsWith('|') && line.endsWith('|'))) return null;
  const [header, rule, ...rows] = lines.map(line => line.slice(1, -1).split('|').map(cell =>
    cell.trim().replace(/^(\x60|\*\*)(.+)\1$/, '$2')));
  if (!header || !rule || header.length !== rule.length || !rule.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
  if (header.length !== 2 && !(header.length === 3 && /^(?:位置|所在位置|出处|来源)$/.test(header[2]!))) return null;
  if (![header, ...rows].every(row => row.length === header.length && row.every(cell =>
    cell && cell.length <= 26 && !executionDetail(cell) && !/[\[\]*~\x60\\<>]/.test(cell)))) return null;
  return (
    <figure className="island-result-pair">
      <figcaption>{header[0]} · {header[1]}</figcaption>
      {rows.map(([label, value], i) => <div key={i}><span>{label}</span><strong>{value}</strong></div>)}
    </figure>
  );
}

export function taskBrief(task: TaskSummary | null, reply?: string) {
  const prose = reply?.trim().replace(/\r\n/g, '\n')
    .replace(/^(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|(?![\s\S]))/gm, '');
  const sections = currentResult(prose ?? '')
    .replace(/^ {0,3}(#{1,6}[ \t]+[^\n]+)$/gm, '\n\n$1\n\n')
    .split(/\n[ \t]*\n/).map(section => section.trim()).filter(Boolean);
  const blocks = sections.filter(section => !heading.test(section));
  const report = Boolean(task?.status === 'succeeded' && reply
    && (reply.length > 140 || blocks.length > 1 || /^\|.*\|$/m.test(reply)));
  const lead = report && sections.length ? reportLead(sections) : null;
  const table = heading.test(sections[0] ?? '') && blocks[0]?.startsWith('|') ? blocks[0] : blocks[1];
  const pair = report && table && comparison(table);
  const raw = (lead ? sections.slice(lead.start, lead.end + 1).join('\n') : reply)
    ?? task?.error ?? task?.action ?? (task ? '任务已完成。' : '还没有可预览的交付。');
  const lines = raw.split(/\r?\n/);
  const visible = lines.filter(line => !executionDetail(plainSummary(line)));
  const omitted = visible.length !== lines.length;
  const summary = plainSummary(visible.join('\n')) || '具体内容见完整报告。';
  const hiddenWarning = omitted && omittedCaution(raw, summary);
  const caveat = [hiddenWarning, lead && verificationNote(sections, lead)].filter(Boolean).join(' · ');
  return { summary, report: report || omitted, pair, caveat };
}
