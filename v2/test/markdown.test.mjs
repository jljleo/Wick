import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { source: code, format: 'module', shortCircuit: true };
} });
const { Markdown } = await import('../renderer/markdown.tsx');
const render = text => JSDOM.fragment(renderToStaticMarkup(createElement(Markdown, { text })));

test('Chinese emphasis works next to text and punctuation, preserving line breaks', () => {
  const view = render('是**用户和对话助手的关系**\n**重点。**接着说 *示例* 和 ~~旧版~~');
  assert.equal(view.textContent, '是用户和对话助手的关系\n重点。接着说 示例 和 旧版');
  assert.deepEqual([...view.querySelectorAll('strong')].map(el => el.textContent), ['用户和对话助手的关系', '重点。']);
  assert.equal(view.querySelector('em')?.textContent, '示例');
  assert.equal(view.querySelector('del')?.textContent, '旧版');
});

test('headings, nested lists, quotes and tables preserve structure and inline formatting', () => {
  const view = render('## 建议\n\n> 引用\n\n3. 步骤\n   - **说明**\n\n| 项目 | 进度 |\n| --- | --- |\n| A | *完成* |');
  assert.equal(view.querySelector('h2')?.textContent, '建议');
  assert.equal(view.querySelector('blockquote')?.textContent, '引用');
  assert.equal(view.querySelector('ol')?.start, 3);
  assert.equal(view.querySelector('ol li ul li strong')?.textContent, '说明');
  assert.equal(view.querySelector('table th')?.textContent, '项目');
  assert.equal(view.querySelector('table td em')?.textContent, '完成');
});

test('escaped markers and code remain literal, even in unfinished fences', () => {
  const view = render('\\*示例\\* 和 `**原样**`\n\n```html\n  <img src=x>\n**文本**');
  assert.match(view.textContent, /^\*示例\* 和 /);
  assert.equal(view.querySelector('code')?.textContent, '**原样**');
  assert.equal(view.querySelector('pre code')?.textContent, '  <img src=x>\n**文本**');
  assert.equal(view.querySelector('img, strong, em'), null);
});

test('untrusted HTML is text, and links and images create no interactive elements or requests', () => {
  const view = render('<img src=x onerror=alert(1)>\n\n[**文档**](https://example.org/a?q=1&b=2) [危险](javascript:alert(1)) [文件](file:///tmp/x) ![图示](https://tracker.invalid/i) https://plain.invalid');
  assert.equal(view.querySelector('a, img, link, script, [src], [href], [onerror]'), null);
  assert.match(view.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.equal(view.querySelector('strong')?.textContent, '文档');
  assert.ok(view.textContent.includes('https://example.org/a?q=1&b=2'));
  assert.match(view.textContent, /危险 文件 图示 https:\/\/plain\.invalid$/);
  assert.doesNotMatch(view.textContent, /javascript:|file:|tracker\.invalid/);
});

test('oversized or deeply nested messages fall back to selectable source without truncation', () => {
  for (const text of ['**开始**' + '字'.repeat(100_000) + '结束', '> '.repeat(100) + '**嵌套**']) {
    assert.equal(render(text).textContent, text);
  }
});

test('a bare URL does not swallow an adjacent emphasized warning', () => {
  for (const [prefix, warning, suffix] of [
    ['See https://example.org/a?bill=123,', 'NEVER pay', ' 128 yuan.'],
    ['见 https://example.invalid/a,', '不要', ' 付款 128 元。'],
    ['见 https://example.org/a?bill=123:VIP用户', '不要', '付款。'],
    ['See https://example.org/a,', "Don't", ' pay 128 yuan.'],
    ['见 https://example.org/a,', '不要', '去www.example.org/pay?bill=123 付款 128 元。'],
  ]) {
    const view = render(prefix + '**' + warning + '**' + suffix);
    assert.equal(view.textContent, prefix + warning + suffix);
    assert.equal(view.querySelector('strong')?.textContent, warning);
  }
});

test('a wide table with mostly empty rows cannot expand to thousands of fabricated cells', () => {
  const text = '| a '.repeat(100) + '|\n' + '| - '.repeat(100) + '|\n' + 'b\n'.repeat(200);
  assert.equal(render(text).textContent, text);
});

test('literal operators and URL characters survive display and text selection', () => {
  const text = '2*3*4 = 24，x*y*z，2**3**4，https://example.org/a?token=abc*abc*def';
  assert.equal(render(text).textContent, text);
});

test('decimal operands and hyphenated URL segments keep literal stars', () => {
  const text = '总计2*3.5*4元。https://example.org/a?token=abc*abc-def*def';
  assert.equal(render(text).textContent, text);
});

test('signed and parenthesized operands keep their multiplication signs', () => {
  const text = '2*3*(4+5)=54，1*2*-3=-6，(1+2)*3*+4=36，x*y*(-z)';
  assert.equal(render(text).textContent, text);
});

test('bare URL parameters stay literal while an adjacent warning stays emphasized', () => {
  for (const url of [
    'https://example.org/search?pattern=*foo*&lang=zh',
    'https://example.org/search?pattern=_foo_&lang=zh',
    'www.example.org/路径?pattern=*foo*&other=_bar_',
    'https://example.org/search?_pattern=*示例*&lang=zh',
  ]) {
    const view = render('见 ' + url + ',**不要**付款。');
    assert.equal(view.textContent, '见 ' + url + ',不要付款。');
    assert.equal(view.querySelector('strong')?.textContent, '不要');
    assert.equal(view.querySelector('a, [href], em'), null);
  }
});

test('assignment punctuation outside a URL does not disable emphasis', () => {
  for (const text of ['x=1;y=', 'https://example.org/?a=1 x=1;y=', '说明？x=1&y=']) {
    const view = render(text + '**不同意**。');
    assert.equal(view.textContent, text + '不同意。');
    assert.equal(view.querySelector('strong')?.textContent, '不同意');
  }
});
