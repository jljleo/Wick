import { useQuery } from '@tanstack/react-query';
import type { BrowserTreeSnapshot } from '../../browser/browser-bridge-contract.ts';
import { api } from '../lib/api.ts';

export const EMPTY_BROWSER_TREE: BrowserTreeSnapshot = {
  running: false,
  port: null,
  error: null,
  browsers: [],
  pendingPairings: [],
};

/**
 * Polls the connected browser tree snapshot at a fixed 2-second foreground interval.
 */
export function useBrowserTree() {
  return useQuery({
    queryKey: ['browser-tree'],
    queryFn: async () => (await api.getBrowserTree?.()) ?? EMPTY_BROWSER_TREE,
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
  });
}
