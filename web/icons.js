// 界面图标：统一 16px 网格、1.6 笔画、圆角端点的内联 SVG，替代大小不一的特殊字符。
const svg = body => `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const icons = {
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  chevronDown: '<path d="m4 6.5 4 4 4-4"/>',
  arrowUpRight: '<path d="M4.5 11.5 11.5 4.5M5.5 4.5h6v6"/>',
  arrowRight: '<path d="M3 8h9.5M8.5 4l4 4-4 4"/>',
  arrowLeft: '<path d="M13 8H3.5M7.5 4l-4 4 4 4"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="m13 13-2.6-2.6"/>',
  chat: '<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.8v-2.8H4A1.5 1.5 0 0 1 2.5 9z"/>',
  doc: '<rect x="3.5" y="2.5" width="9" height="11" rx="1.5"/><path d="M6 6h4M6 8.5h4M6 11h2.5"/>',
  spark: '<path d="M8 2.5 9.3 6.7 13.5 8l-4.2 1.3L8 13.5 6.7 9.3 2.5 8l4.2-1.3z"/>',
  check: '<path d="m3.5 8.5 3 3 6-6"/>',
  key: '<circle cx="6" cy="10" r="2.5"/><path d="M8 8l5-5M11 5l1.5 1.5M9.5 6.5 11 8"/>',
  dots: '<circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none"/>',
  upload: '<path d="M8 11.5v-8M5 6.5 8 3.5l3 3"/><path d="M3 12.5h10"/>',
};

export function icon(name) {
  return svg(icons[name] ?? '');
}
