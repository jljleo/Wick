import type { AppTheme, WickApi } from '../../electron/contract.ts';

export function getDesktopApi(): WickApi {
  if (!window.wick) throw new Error('桌面服务不可用，请重新启动 Wick。');
  return window.wick;
}

export function applyDocumentTheme(theme: AppTheme, reduceMotion: boolean): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.reduceMotion = String(reduceMotion);
}
