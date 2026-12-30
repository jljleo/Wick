import type { ComponentProps } from 'react';
import { Button } from './basic.tsx';
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { Hint } from './hint.tsx';
import { Check } from 'reicon-react';

export function IconButton({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <Hint text={label}><Button {...props} aria-label={label} /></Hint>;
}

export function Checkbox(props: BaseCheckbox.Root.Props) {
  return <BaseCheckbox.Root className="checkbox" {...props}>
    <BaseCheckbox.Indicator><Check aria-hidden="true" /></BaseCheckbox.Indicator>
  </BaseCheckbox.Root>;
}

export function Switch(props: BaseSwitch.Root.Props) {
  return <BaseSwitch.Root className="switch" {...props}><BaseSwitch.Thumb /></BaseSwitch.Root>;
}

function followCheckedSegment(indicator: HTMLSpanElement) {
  const group = indicator.parentElement!;
  let target: DOMRectInit | undefined;
  function position(slide: boolean) {
    const checked = group.querySelector('.segment[aria-checked="true"]');
    indicator.hidden = !checked;
    if (!checked) {
      target = undefined;
      return;
    }
    const bounds = group.getBoundingClientRect();
    const { left, top, width, height } = checked.getBoundingClientRect();
    const x = left - bounds.left;
    const y = top - bounds.top;
    if (target && target.x === x && target.y === y && target.width === width && target.height === height) return;
    indicator.toggleAttribute('data-slide', slide && !!target);
    target = { x, y, width, height };
    indicator.style.transform = `translate(${x}px, ${y}px)`;
    indicator.style.width = `${width}px`;
    indicator.style.height = `${height}px`;
  }
  position(false);
  const selection = new MutationObserver(() => position(true));
  selection.observe(group, { subtree: true, attributeFilter: ['aria-checked'] });
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => position(false)) : undefined;
  resize?.observe(group);
  for (const segment of group.querySelectorAll('.segment')) resize?.observe(segment);
  return () => {
    selection.disconnect();
    resize?.disconnect();
  };
}

export function Segments<T extends string>({ options, label, className, ...props }: RadioGroup.Props<T> & {
  options: readonly T[]; label(value: T): string;
}) {
  return <RadioGroup {...props} className={className ?? 'segments'}>
    <span key={JSON.stringify(options)} ref={followCheckedSegment} className="segment-indicator" aria-hidden="true" />
    {options.map(value => <Radio.Root key={value} value={value} className="segment">{label(value)}</Radio.Root>)}
  </RadioGroup>;
}
