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

export function Segments<T extends string>({ options, label, className, ...props }: RadioGroup.Props<T> & {
  options: readonly T[]; label(value: T): string;
}) {
  return <RadioGroup {...props} className={className ?? 'segments'}>
    {options.map(value => <Radio.Root key={value} value={value} className="segment">{label(value)}</Radio.Root>)}
  </RadioGroup>;
}
