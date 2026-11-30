import type { JSX } from 'react';
import * as Checkbox from '@radix-ui/react-checkbox';

export interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
}

export function ToggleSwitch({ id, checked, disabled, onCheckedChange, ariaLabel }: ToggleSwitchProps): JSX.Element {
  return <Checkbox.Root id={id} className="toggle-switch" checked={checked} disabled={disabled} aria-label={ariaLabel} onCheckedChange={value => onCheckedChange(value === true)}><span className="toggle-thumb" /></Checkbox.Root>;
}
