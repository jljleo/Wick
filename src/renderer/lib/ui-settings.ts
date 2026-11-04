export const UI_SETTINGS_KEY = 'goallead-ui-settings-v1';

export const DEFAULT_UI_SETTINGS = Object.freeze({
  restoreLastProject: true,
  sendShortcut: 'mod-enter' as const,
  density: 'comfortable' as const,
  reduceMotion: false,
});

export type UiSettings = {
  restoreLastProject: boolean;
  sendShortcut: 'mod-enter' | 'enter';
  density: 'comfortable' | 'compact';
  reduceMotion: boolean;
};

export function normalizeUiSettings(value: unknown): UiSettings {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    restoreLastProject: typeof input.restoreLastProject === 'boolean' ? input.restoreLastProject : DEFAULT_UI_SETTINGS.restoreLastProject,
    sendShortcut: input.sendShortcut === 'enter' ? 'enter' : 'mod-enter',
    density: input.density === 'compact' ? 'compact' : 'comfortable',
    reduceMotion: typeof input.reduceMotion === 'boolean' ? input.reduceMotion : DEFAULT_UI_SETTINGS.reduceMotion,
  };
}

type UiStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function loadUiSettings(storage: Pick<UiStorage, 'getItem'> = localStorage) {
  try { return normalizeUiSettings(JSON.parse(storage.getItem(UI_SETTINGS_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_UI_SETTINGS } as UiSettings; }
}

export function saveUiSettings(value: UiSettings, storage: Pick<UiStorage, 'setItem'> = localStorage) {
  const settings = normalizeUiSettings(value);
  storage.setItem(UI_SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

export type SendKeyEvent = {
  key: string;
  keyCode: number;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  nativeEvent?: { isComposing: boolean };
  isComposing?: boolean;
};

export function shouldSendOnKeydown(event: SendKeyEvent, shortcut: UiSettings['sendShortcut']) {
  if (event.key !== 'Enter' || event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229 || event.altKey) return false;
  if (event.metaKey || event.ctrlKey) return true;
  return shortcut === 'enter' && !event.shiftKey;
}

export function nextChoiceIndex(current: number, key: string, count: number) {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return (current + (key === 'ArrowUp' ? -1 : 1) + count) % count;
}
