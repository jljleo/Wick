// Only for compact previews. Approval prompts and full reports must retain the original evidence.
export function executionDetail(line: string) {
  return /(?:^|[\s：:("'\x60])(?:~?\/|[a-z]:\\)|\/(?:Users|private|tmp|home|bin|var|opt|usr)\/|\b(?:npm|npx|pnpm|yarn|git|bun|node|bash|zsh|curl|pytest|python3?|make|cargo|docker|grep|cat|echo|cd|ls|pwd)\s+\S|退出码|命令记录|（协议）|^\s*\$ /i.test(line);
}

export function stepFailureNotice(items: readonly string[]) {
  const last = items.findLastIndex(item => item.startsWith('命令记录') && / · 退出码 (?!0$)-?\d+$/.test(item));
  if (last < 0) return;
  const testedLater = items.slice(last + 1).some(item => item.startsWith('测试通过（协议）· '));
  return { testedLater, text: testedLater ? '有步骤执行失败，随后常规测试通过' : '有步骤执行失败' };
}

// Other gaps can be verbatim user constraints containing paths and commands.
export function gapLabel(item: string): string {
  switch (item) {
    case '原始要求是否达成': return '实际效果';
    case '接口是否保持不变': return item;
    case '移动端验证记录': return '移动端';
    case '桌面端验证记录': return '桌面端';
    case '单元测试通过记录': return '单元测试结果';
    case '测试通过记录': return '常规测试结果';
    default: return item.length <= 24 && !/不要|不能|禁止|不得|别改|只允许|不许|[\/\\]/.test(item)
      ? cardLine(item, '其他限制') : '其他限制';
  }
}

export function cardLine(text: string, fallback: string) {
  const line = text.trim().split(/\r?\n|。(?=.)/, 1)[0]!.replace(/^\s*(?:#{1,6}|[-*+>])\s+/, '')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|~~|\x60/g, '').trim();
  if (!line || /\||~~~/.test(line) || executionDetail(line)) return fallback;
  return line.length > 80 ? line.slice(0, 79) + '…' : line;
}

export const pendingCheck = /未(?:核实|验证|确认|覆盖|测试|实测|检查|核对|能完成)|无法(?:确认|验证)|待(?:验证|核实|确认)|尚缺验证/;
const blocker = /未通过|暂不可|失败|中断|受阻/;
export const isCaution = (text: string) => pendingCheck.test(text) || blocker.test(text) || /无记录|还没(?:有)?(?:验证|测|确认)/.test(text);

export function currentResult(text: string) {
  return text.replace(/(?:修改|修复|调整)前[^。！？\n，,；;]{0,60}(?:失败|未通过)[。！？\n，,；;\s*+>-]+(?=(?:修改|修复|调整)后)/g, '');
}

// Keep one blocker and one open check. A pending check cannot displace a later failure.
export function omittedCaution(text: string, visible: string) {
  let failure = '', pending = '';
  for (const part of currentResult(text).split(/[。！？\n]/)) {
    if (!isCaution(part)) continue;
    const line = cardLine(part, '');
    const clauses = isCaution(line) ? [line] : part.split(/[，；,;]/).map(clause => cardLine(clause, '')).filter(isCaution);
    for (const clause of clauses) {
      if (visible.includes(clause)) continue;
      if (blocker.test(clause)) failure ||= clause;
      else pending ||= clause;
    }
    if (blocker.test(part) && !clauses.some(c => blocker.test(c))) failure ||= '有步骤失败，详见完整报告';
    if (!clauses.length && !blocker.test(part)) pending ||= '仍有内容待核实，详见完整报告';
    if (failure && pending) break;
  }
  return [failure, pending].filter(Boolean).join('，');
}
