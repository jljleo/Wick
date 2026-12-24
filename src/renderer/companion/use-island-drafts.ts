import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import type { IslandDrawerTab } from '../../electron/island-machine.ts';
import type { BrowserTarget } from '../../electron/contract.ts';
import type { OfferRefineDraft, ScreenInputScope } from '../store/app-store.ts';

export const HOME_VALUE = '__home__';

type DrawerRequestRef = {
  requestId: string;
  text: string;
  target?: BrowserTarget;
  stagedImageIds: string[];
  stagedFileContextIds: string[];
} | null;

export function islandScope(destination: string): ScreenInputScope {
  return destination === HOME_VALUE ? 'companion' : `companion:${destination}`;
}

// The drawer unmounts on every card switch. Keep each draft and its retry identity in the island.
export function useIslandDrafts(commandTaskId: string | undefined, tab: IslandDrawerTab | null) {
  const [destination, setDestination] = useState(commandTaskId ?? HOME_VALUE);
  useLayoutEffect(() => {
    // 任务视图自己选择首张卡，不能在子组件选定后再把目标改回 Home。
    if (tab === 'tasks') return;
    setDestination(commandTaskId ?? HOME_VALUE);
  }, [commandTaskId, tab]);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [homeTarget, setHomeTarget] = useState<BrowserTarget | null>(null);
  const prefilled = useRef<OfferRefineDraft | null>(null);
  const requests = useRef(new Map<string, { current: DrawerRequestRef }>());
  const requestFor = useCallback((key: string) => {
    let slot = requests.current.get(key);
    if (!slot) {
      slot = { current: null };
      requests.current.set(key, slot);
    }
    return slot;
  }, []);
  const setText = useCallback((key: string, value: SetStateAction<string>) => {
    setTexts(current => {
      const previous = current[key] ?? '';
      const next = typeof value === 'function' ? value(previous) : value;
      if (next === previous) return current;
      const result = { ...current };
      if (next) result[key] = next;
      else delete result[key];
      return result;
    });
  }, []);
  return { destination, setDestination, texts, setText, homeTarget, setHomeTarget, requestFor, prefilled };
}
