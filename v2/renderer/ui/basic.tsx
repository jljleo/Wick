import type { ComponentProps } from 'react';
import { Field } from '@base-ui/react/field';

export { Button } from '@base-ui/react/button';
export { Collapsible } from '@base-ui/react/collapsible';
export { Input } from '@base-ui/react/input';

export function Textarea({ value, onValueChange, ...props }: Omit<ComponentProps<'textarea'>, 'onChange'> & {
  onValueChange(value: string): void;
}) {
  return <Field.Control value={value} onValueChange={onValueChange} render={<textarea {...props} />} />;
}
