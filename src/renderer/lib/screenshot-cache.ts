const SCREENSHOT_CACHE_LIMIT = 40;
const SCREENSHOT_CACHE_MAX_CHARS = 2 * 1024 * 1024;
const screenshotCache = new Map<string, string>();

export function getCachedScreenshot(key: string): string | undefined {
  return screenshotCache.get(key);
}

export function rememberScreenshot(key: string, value: string): void {
  if (value.length > SCREENSHOT_CACHE_MAX_CHARS) return;
  screenshotCache.set(key, value);
  if (screenshotCache.size <= SCREENSHOT_CACHE_LIMIT) return;
  const oldest = screenshotCache.keys().next().value;
  if (oldest !== undefined) screenshotCache.delete(oldest);
}

/** 任务被删除时连同它的截图一起丢弃，避免长会话里缓存只增不减。 */
export function evictTaskScreenshots(taskId: string): void {
  const prefix = `${taskId}:`;
  for (const key of screenshotCache.keys()) {
    if (key.startsWith(prefix)) screenshotCache.delete(key);
  }
}
