import * as React from 'react';
import { cn } from '../../lib/cn.ts';

// Adapted from the MIT-licensed shadcn/ui new-york Textarea component.
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea"
    className={cn(
      'flex min-h-16 w-full rounded-[8px] border border-border bg-transparent px-3 py-2 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )} {...props} />;
}
export { Textarea };
