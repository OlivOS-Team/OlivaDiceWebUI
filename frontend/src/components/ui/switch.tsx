import * as React from 'react';
import * as SwitchPrimitives from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      'peer inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-sm border ' +
        'transition-colors focus-visible:outline-none focus-visible:ring-2 ' +
        'focus-visible:ring-ring focus-visible:ring-offset-0 ' +
        'disabled:cursor-not-allowed disabled:opacity-50 ' +
        'data-[state=checked]:border-primary data-[state=checked]:bg-primary ' +
        'data-[state=unchecked]:border-input data-[state=unchecked]:bg-muted',
      className,
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        'pointer-events-none block h-3.5 w-3.5 rounded-[1px] transition-transform ' +
          'data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-primary-foreground ' +
          'data-[state=unchecked]:translate-x-[2px] data-[state=unchecked]:bg-muted-foreground/80',
      )}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
