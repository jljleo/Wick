/** 相对时间：列表与抽屉统一口径，避免两处各写一遍「刚刚/分钟前」。 */
export function formatRelativeTime(value: string, now = Date.now()): string {
  const age = Math.max(0, now - Date.parse(value));
  if (!Number.isFinite(age)) return '';
  if (age < 60_000) return '刚刚';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} 分钟前`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} 小时前`;
  return `${Math.floor(age / 86_400_000)} 天前`;
}
