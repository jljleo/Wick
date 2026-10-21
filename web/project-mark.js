// 项目标记简称：中文取前两个字，英文取词首字母；重名时扩展字符或追加序号区分。
// 完整名称始终保留在悬停提示与可访问名称中，简称只负责快速识别。
const CJK = /[㐀-鿿豈-﫿]/;

export function projectMark(name) {
  const text = String(name ?? '').trim();
  if (!text) return '?';
  if (CJK.test(text)) return [...text].slice(0, 2).join('');
  const words = text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) {
    const word = [...words[0]];
    return word[0].toUpperCase() + (word[1] ? word[1].toLowerCase() : '');
  }
  return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
}

export function projectMarks(names) {
  const used = new Set();
  return names.map(name => {
    const base = projectMark(name);
    let mark = base;
    if (used.has(mark.toLowerCase())) {
      const text = String(name ?? '');
      const chars = [...text.replace(/[^\p{L}\p{N}]/gu, '')];
      let length = base.length + 1;
      while (used.has(mark.toLowerCase()) && length <= chars.length && length <= 3) {
        mark = CJK.test(text)
          ? chars.slice(0, length).join('')
          : base[0] + chars.slice(1, length).join('').toLowerCase();
        length++;
      }
      let suffix = 2;
      while (used.has(mark.toLowerCase())) {
        mark = `${base}${suffix}`;
        suffix++;
      }
    }
    used.add(mark.toLowerCase());
    return mark;
  });
}
