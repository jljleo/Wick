import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

const originalConsoleError = console.error;
let unexpectedConsoleErrors: string[] = [];

function guardedConsoleError(...args: unknown[]) {
  unexpectedConsoleErrors.push(
    args.map(arg => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(' '),
  );
  originalConsoleError(...args);
}

beforeEach(() => {
  unexpectedConsoleErrors = [];
  console.error = guardedConsoleError;
});

afterEach(() => {
  cleanup();
  console.error = originalConsoleError;
  localStorage.clear();
  document.documentElement.removeAttribute('data-ui-density');
  document.documentElement.removeAttribute('data-reduce-motion');
  if (unexpectedConsoleErrors.length > 0) {
    const messages = unexpectedConsoleErrors.join('\n');
    unexpectedConsoleErrors = [];
    throw new Error(`Unexpected console.error during UI test:\n${messages}`);
  }
});

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
}

if (!globalThis.requestAnimationFrame) {
  globalThis.requestAnimationFrame = callback => setTimeout(() => callback(Date.now()), 0) as unknown as number;
  globalThis.cancelAnimationFrame = handle => clearTimeout(handle);
}

window.confirm = vi.fn(() => true);
