import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { SafeMarkdown } from '../../src/renderer/components/SafeMarkdown.tsx';

test('安全链接复制到剪贴板并提示，复制失败不产生未处理异常', async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  render(<SafeMarkdown content={'[查看资料](https://example.org/report)'} />);
  await user.click(screen.getByRole('link', { name: '查看资料' }));
  expect(copy).toHaveBeenCalledWith('https://example.org/report');
  expect(await screen.findByText('已复制链接')).toBeInTheDocument();
  copy.mockRejectedValueOnce(new Error('clipboard unavailable'));
  await user.click(screen.getByRole('link', { name: '查看资料' }));
  expect(await screen.findByText('复制失败')).toBeInTheDocument();
  copy.mockRestore();
});

test('代码复制失败不会泄漏未处理的 Promise 异常', async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('clipboard unavailable'));
  render(<SafeMarkdown content={'```\n内容\n```'} />);
  await user.click(screen.getByRole('button', { name: '复制代码' }));
  expect(copy).toHaveBeenCalledWith('内容\n');
  copy.mockRestore();
});

test('渲染表格和代码，拒绝可执行内容与不安全链接', async () => {
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const { container } = render(<SafeMarkdown content={'# 报告\n\n| 名称 | 结果 |\n| --- | --- |\n| A | 完成 |\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n\n[危险](javascript:alert(1)) [安全](https://example.org)\n\n```ts\nconst a = 1;\n```'} />);
  expect(screen.getByRole('heading', { name: '报告' })).toBeInTheDocument();
  expect(screen.getByRole('table')).toHaveTextContent('完成');
  expect(container.querySelector('script, img')).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(screen.getByRole('link', { name: '安全' })).toHaveAttribute('href', 'https://example.org');
  await userEvent.click(screen.getByRole('button', { name: '复制代码' }));
  expect(copy).toHaveBeenCalledWith('const a = 1;\n');
});
