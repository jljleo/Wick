import { test, expect } from 'vitest';
import { installRendererDiagnostics } from '../../src/renderer/lib/diagnostics.ts';
import { mockApi } from './mock-api.ts';

test('Renderer 错误诊断只上报事件名和错误类型', () => {
  installRendererDiagnostics();

  const error = new Event('error');
  Object.defineProperty(error, 'error', { value: new TypeError('private message') });
  window.dispatchEvent(error);
  const rejection = new Event('unhandledrejection');
  Object.defineProperty(rejection, 'reason', { value: new Error('private rejection') });
  window.dispatchEvent(rejection);

  expect(mockApi.reportRendererEvent).toHaveBeenNthCalledWith(1, {
    event: 'renderer.error',
    errorName: 'TypeError',
  });
  expect(mockApi.reportRendererEvent).toHaveBeenNthCalledWith(2, {
    event: 'renderer.unhandledrejection',
    errorName: 'Error',
  });
});
