import type { ThinkingLevel } from '../../pi/pi-contract.ts';

export function nextThinkingLevel(levels: readonly ThinkingLevel[], current: ThinkingLevel | undefined): ThinkingLevel {
  if (current && levels.includes(current)) return current;
  if (levels.includes('medium')) return 'medium';
  return levels[0] ?? 'off';
}
