import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_UI_SETTINGS,
  loadUiSettings,
  saveUiSettings,
  shouldSendOnKeydown,
  type SendKeyEvent,
  type UiSettings,
} from '../lib/ui-settings.ts';

type UiSettingsContextValue = {
  settings: UiSettings;
  update: (patch: Partial<UiSettings>) => void;
  reset: () => void;
  error: string;
  shouldSend: (event: SendKeyEvent) => boolean;
};

const UiSettingsContext = createContext<UiSettingsContextValue | null>(null);

export function UiSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(loadUiSettings);
  const [error, setError] = useState('');

  useEffect(() => {
    document.documentElement.dataset.uiDensity = settings.density;
    document.documentElement.dataset.reduceMotion = settings.reduceMotion ? 'always' : 'system';
  }, [settings.density, settings.reduceMotion]);

  const save = useCallback((next: UiSettings) => {
    try {
      const saved = saveUiSettings(next);
      setSettings(saved);
      setError('');
    } catch (cause) {
      setError(`保存界面设置失败：${cause instanceof Error ? cause.message : '本地存储不可用'}`);
    }
  }, []);

  const value = useMemo<UiSettingsContextValue>(() => ({
    settings,
    update: patch => save({ ...settings, ...patch }),
    reset: () => save({ ...DEFAULT_UI_SETTINGS }),
    error,
    shouldSend: event => shouldSendOnKeydown(event, settings.sendShortcut),
  }), [error, save, settings]);

  return <UiSettingsContext.Provider value={value}>{children}</UiSettingsContext.Provider>;
}

export function useUiSettings() {
  const value = useContext(UiSettingsContext);
  if (!value) throw new Error('useUiSettings 必须在 UiSettingsProvider 内使用');
  return value;
}
