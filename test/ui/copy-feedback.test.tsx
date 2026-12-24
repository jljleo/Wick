import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useCopyFeedback } from '../../src/renderer/hooks/use-copy-feedback.ts';

test('严格模式模拟重挂载后，复制成功与失败仍有反馈', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const { result, unmount } = renderHook(() => useCopyFeedback(), { wrapper: StrictMode });
  try {
    await act(async () => { await result.current.copy('本次结果'); });
    expect(result.current.copied).toBe(true);
    await act(async () => { await result.current.copy('最新结果'); });
    expect(result.current.failed).toBe(true);
  } finally {
    unmount();
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
