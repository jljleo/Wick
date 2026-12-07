import { describe, expect, test } from 'vitest';
import { getCachedScreenshot, rememberScreenshot } from '../../src/renderer/lib/screenshot-cache.ts';

describe('screenshot cache', () => {
  test('keeps successful payloads bounded and rejects oversized values', () => {
    const atLimit = 'x'.repeat(2 * 1024 * 1024);
    const overLimit = `${atLimit}x`;
    rememberScreenshot('at-limit', atLimit);
    rememberScreenshot('over-limit', overLimit);

    expect(getCachedScreenshot('at-limit')).toBe(atLimit);
    expect(getCachedScreenshot('over-limit')).toBeUndefined();

    for (let index = 0; index < 41; index += 1) {
      rememberScreenshot(`bounded-${index}`, `image-${index}`);
    }
    expect(getCachedScreenshot('bounded-0')).toBeUndefined();
    expect(getCachedScreenshot('bounded-1')).toBe('image-1');
    expect(getCachedScreenshot('bounded-40')).toBe('image-40');
  });
});
