import { useMemo } from 'react';
import type { BrowserTarget } from '../../electron/contract.ts';
import type { BrowserTreeSnapshot } from '../../browser/browser-bridge-contract.ts';

export type BrowserChoice = {
  target: BrowserTarget;
  label: string;
  active: boolean;
};

/** 浏览器标签选择项：抽屉与工作台共用同一份扁平化与匹配逻辑。 */
export function useBrowserChoices(tree: BrowserTreeSnapshot | null | undefined): {
  choices: BrowserChoice[];
  labelFor: (target: BrowserTarget | null | undefined) => string;
  exists: (target: BrowserTarget | null | undefined) => boolean;
  stale: (target: BrowserTarget | null | undefined) => boolean;
} {
  return useMemo(() => {
    const choices = tree?.browsers.flatMap(browser =>
      browser.tabs.map(tab => ({
        target: { browserId: browser.browserId, tabId: tab.tabId },
        label: `${browser.browserName} · ${tab.title || tab.url}`,
        active: tab.active,
      })),
    ) ?? [];
    const exists = (target: BrowserTarget | null | undefined) => Boolean(target)
      && choices.some(choice => choice.target.browserId === target?.browserId && choice.target.tabId === target?.tabId);
    return {
      choices,
      exists,
      stale: (target: BrowserTarget | null | undefined) => Boolean(target && tree && !exists(target)),
      labelFor: (target: BrowserTarget | null | undefined) =>
        choices.find(choice => choice.target.browserId === target?.browserId && choice.target.tabId === target?.tabId)?.label
        ?? '已选网页',
    };
  }, [tree]);
}
