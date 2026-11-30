import type { AppTheme, GoalLeadApi } from '../../electron/contract.ts';

export function getDesktopApi(): GoalLeadApi {
  if (!window.goallead) throw new Error('桌面服务不可用，请重新启动 WALLA。');
  return window.goallead;
}

export function applyDocumentTheme(theme: AppTheme, reduceMotion: boolean): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.reduceMotion = String(reduceMotion);
}
