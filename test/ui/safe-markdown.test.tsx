import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { SafeMarkdown } from '../../src/renderer/components/SafeMarkdown.tsx';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

let cleanupBridge: (() => void) | undefined;
afterEach(() => {
  cleanupBridge?.();
  cleanupBridge = undefined;
});

test('安全链接支持弹出确认打开默认浏览器或复制到剪贴板', async () => {
  const user = userEvent.setup();
  const fake = new FakeGoalLeadBridge();
  cleanupBridge = fake.installAsWindowGlobal();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  render(<SafeMarkdown content={'[查看资料](https://example.org/report)'} />);
  await user.click(screen.getByRole('link', { name: '查看资料' }));
  const region = screen.getByRole('region', { name: '外部链接操作' });
  expect(region).toHaveTextContent('https://example.org/report');
  // 高于 QuickLook 的 z-80，链接确认层不会被预览弹窗盖住。
  expect(region.className).toContain('z-[95]');

  await user.click(screen.getByRole('button', { name: '复制链接' }));
  expect(copy).toHaveBeenCalledWith('https://example.org/report');
  expect(await screen.findByText('已复制链接')).toBeInTheDocument();

  copy.mockRejectedValueOnce(new Error('clipboard unavailable'));
  await user.click(screen.getByRole('button', { name: '复制链接' }));
  expect(await screen.findByText('复制失败')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '打开链接' }));
  await waitFor(() => expect(fake.recordCalls('openExternalUrl').at(-1)).toEqual([{ url: 'https://example.org/report' }]));
  copy.mockRestore();
});

test('代码复制失败不会泄漏未处理的 Promise 异常并提示失败状态', async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('clipboard unavailable'));
  render(<SafeMarkdown content={'```\n内容\n```'} />);
  await user.click(screen.getByRole('button', { name: '复制代码' }));
  expect(copy).toHaveBeenCalledWith('内容\n');
  expect(await screen.findByText('复制失败')).toBeInTheDocument();
  copy.mockRestore();
});

test('渲染表格、图片占位、高亮嵌套代码并拒绝可执行内容与不安全链接', async () => {
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const { container } = render(<SafeMarkdown content={'# 报告\n\n![图表](https://example.org/a.png)\n\n| 名称 | 结果 |\n| --- | --- |\n| A | 完成 |\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n\n[危险](javascript:alert(1)) [安全](https://example.org)\n\n```ts\nconst a = 1;\n```'} />);
  expect(screen.getByRole('heading', { name: '报告' })).toBeInTheDocument();
  expect(screen.getByText('[图片: 图表]')).toBeInTheDocument();
  expect(screen.getByRole('table')).toHaveTextContent('完成');
  expect(container.querySelector('script, img')).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(screen.getByRole('link', { name: '安全' })).toHaveAttribute('href', 'https://example.org');
  await userEvent.click(screen.getByRole('button', { name: '复制代码' }));
  expect(copy).toHaveBeenCalledWith('const a = 1;\n');
});

test('已知语言显示语法 token，未知语言回退且复制保留完整源代码', async () => {
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const { container } = render(
    <SafeMarkdown content={'```ts\nconst answer: number = 42;\n```\n\n```madeuplang\nraw <b>text</b>\n```'} />,
  );

  expect(container.querySelector('.hljs-keyword')).toHaveTextContent('const');
  expect(container.querySelector('.hljs-number')).toHaveTextContent('42');
  const blocks = container.querySelectorAll('pre');
  expect(blocks).toHaveLength(2);
  expect(blocks[1]!.querySelector('[class*="hljs-"]')).toBeNull();
  expect(blocks[1]).toHaveTextContent('raw <b>text</b>');
  expect(blocks[1]!.querySelector('b')).toBeNull();

  await userEvent.click(screen.getAllByRole('button', { name: '复制代码' })[0]!);
  expect(copy).toHaveBeenCalledWith('const answer: number = 42;\n');
  copy.mockRestore();
});

test('长文顶部外链的操作栏锚定于触发链接的弹层中，而非追加在全文末尾', async () => {
  const user = userEvent.setup();
  const fake = new FakeGoalLeadBridge();
  cleanupBridge = fake.installAsWindowGlobal();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const { container } = render(
    <SafeMarkdown content={'开头说明：[顶部链接](https://example.org/top)\n\n正文尾部段落'} />,
  );
  const root = container.querySelector('.safe-markdown');
  expect(root).toBeTruthy();

  await user.click(screen.getByRole('link', { name: '顶部链接' }));
  const region = await screen.findByRole('region', { name: '外部链接操作' });
  expect(root?.contains(region)).toBe(false);
  expect(region).toHaveTextContent('https://example.org/top');

  await user.click(screen.getByRole('button', { name: '复制链接' }));
  expect(await screen.findByText('已复制链接')).toBeInTheDocument();
  copy.mockRestore();
});

test('两个代码块各自使用命名分组隔离显隐，且复制成功与失败反馈互不串扰', async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText');
  render(
    <div className="group">
      <SafeMarkdown content={'```ts\nconst first = 1;\n```\n\n```js\nconst second = 2;\n```'} />
    </div>,
  );

  const buttons = screen.getAllByRole('button', { name: '复制代码' });
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    const container = button.parentElement?.parentElement;
    expect(container).toBeTruthy();
    const containerTokens = container!.className.split(/\s+/);
    expect(containerTokens).toContain('group/code-block');
    expect(containerTokens).not.toContain('group');

    const btnTokens = button.className.split(/\s+/);
    expect(btnTokens).toContain('opacity-0');
    expect(btnTokens).toContain('group-hover/code-block:opacity-100');
    expect(btnTokens).toContain('group-focus-within/code-block:opacity-100');
    expect(btnTokens).toContain('focus-visible:opacity-100');
    expect(btnTokens).not.toContain('group-hover:opacity-100');
    expect(btnTokens).not.toContain('group-focus-within:opacity-100');
  }

  copy.mockResolvedValueOnce();
  await user.click(buttons[0]!);
  await waitFor(() => expect(buttons[0]).toHaveTextContent('已复制'));
  expect(buttons[0]!.className.split(/\s+/)).toContain('opacity-100');
  expect(buttons[1]).toHaveTextContent('复制');
  expect(buttons[1]!.className.split(/\s+/)).toContain('opacity-0');
  expect(buttons[1]!.className.split(/\s+/)).not.toContain('opacity-100');

  copy.mockRejectedValueOnce(new Error('clipboard unavailable'));
  await user.click(buttons[1]!);
  await waitFor(() => expect(buttons[1]).toHaveTextContent('复制失败'));
  expect(buttons[1]!.className.split(/\s+/)).toContain('opacity-100');
  copy.mockRestore();
});
