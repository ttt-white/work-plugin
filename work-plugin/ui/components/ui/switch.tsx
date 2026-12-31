// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import * as React from 'react';
import * as SwitchPrimitive from 'radix-ui/switch';

import { cn } from './class-names';
import { useFieldControlProps } from './field';

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  const field = useFieldControlProps(props);
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'focus-visible:ring-ring/50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/30 relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent p-0.5 transition-colors outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
      {...field}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="bg-primary-foreground pointer-events-none block size-3.5 translate-x-0 rounded-full shadow-sm transition-transform data-[state=checked]:translate-x-4"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
