import type { ReactNode, Ref } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown, Search } from 'reicon-react';
import { CSPProvider } from '@base-ui/react/csp-provider';

export function SearchList<T>({ label, inputRef, query, update, items, choose, children }: {
  label: string; inputRef?: Ref<HTMLInputElement>; query: string; update(value: string): void;
  items: T[]; choose(item: T): void; children: ReactNode;
}) {
  return <Combobox.Root<T> inline open autoHighlight filteredItems={items} value={null}
    inputValue={query} onInputValueChange={(value, details) => {
      if (details.reason === 'input-change' || details.reason === 'input-clear' || details.reason === 'clear-press') update(value);
    }}
    onValueChange={item => { if (item != null) choose(item); }}>
    <label className="search">
      <Search aria-hidden="true" />
      <Combobox.Input ref={inputRef} data-focus type="search" aria-label={label} placeholder={label} />
    </label>
    {children}
  </Combobox.Root>;
}

export function NoMatches({ children }: { children: ReactNode }) {
  return <div className="no-matches">
    <span role="status">{children}</span>
    <Combobox.Clear keepMounted tabIndex={0} className="link">清空搜索</Combobox.Clear>
  </div>;
}

export const Options = Combobox.List;
export const Option = Combobox.Item;

export function Select({ label, value, options, update }: {
  label: string; value: string; options: { value: string; label: string }[]; update(value: string): void;
}) {
  return <CSPProvider disableStyleElements>
    <BaseSelect.Root items={options} value={value} onValueChange={next => { if (next !== null) update(next); }}>
      <BaseSelect.Trigger className="select-trigger" aria-label={label}>
        <BaseSelect.Value /><ChevronDown aria-hidden="true" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="select-positioner" alignItemWithTrigger={false} sideOffset={4}>
          <BaseSelect.Popup className="select-popup">
            <BaseSelect.List>
              {options.map(option => <BaseSelect.Item key={option.value} value={option.value} className="select-item">
                <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator className="select-indicator"><Check aria-hidden="true" /></BaseSelect.ItemIndicator>
              </BaseSelect.Item>)}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  </CSPProvider>;
}
