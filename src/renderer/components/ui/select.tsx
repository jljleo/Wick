import * as SelectPrimitive from '@radix-ui/react-select';
import type * as React from 'react';
import { cn } from '../../lib/cn.ts';
import { AppIcon, Check, ChevronDown, ChevronUp } from './icon.tsx';

const Select = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger data-slot="select-trigger" className={cn('app-select-trigger', className)} {...props}>
      {children}
      <SelectPrimitive.Icon asChild><AppIcon icon={ChevronDown} /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({ className, children, position = 'popper', onEscapeKeyDown, ...props }: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn('app-select-content', className)}
        position={position}
        sideOffset={6}
        {...props}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) {
            event.preventDefault();
            return;
          }
          onEscapeKeyDown?.(event);
        }}
      >
        <SelectPrimitive.ScrollUpButton className="app-select-scroll"><AppIcon icon={ChevronUp} /></SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="app-select-viewport" nonce={window.goallead.cspNonce}>{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="app-select-scroll"><AppIcon icon={ChevronDown} /></SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label data-slot="select-label" className={cn('app-select-label', className)} {...props} />;
}

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item data-slot="select-item" className={cn('app-select-item', className)} {...props}>
      <span className="app-select-item-text"><SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText></span>
      <SelectPrimitive.ItemIndicator className="app-select-item-check"><AppIcon icon={Check} /></SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue };
