import * as React from 'react';
import * as SliderPrimitive from 'radix-ui/slider';

import { cn } from '@/lib/class-names';

type SliderProps = React.ComponentProps<typeof SliderPrimitive.Root> & {
  thumbLabels?: readonly string[];
  thumbValueLabels?: readonly string[];
};

function Slider({ className, value, defaultValue, thumbLabels, thumbValueLabels, ...props }: SliderProps): React.ReactElement {
  const thumbCount = Math.max((value ?? defaultValue)?.length ?? 1, 1);

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn('relative flex w-full touch-none items-center select-none', 'data-[disabled]:opacity-50', className)}
      value={value}
      defaultValue={defaultValue}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className="bg-primary/20 relative h-1.5 w-full grow overflow-hidden rounded-full"
      >
        <SliderPrimitive.Range data-slot="slider-range" className="bg-primary absolute h-full" />
      </SliderPrimitive.Track>
      {Array.from({ length: thumbCount }, (_, index) => (
        <SliderPrimitive.Thumb
          key={index}
          data-slot="slider-thumb"
          aria-label={thumbLabels?.[index]}
          aria-valuetext={thumbValueLabels?.[index]}
          className={cn(
            'border-primary/40 bg-background block size-4 rounded-full border shadow-sm',
            'focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none',
            'disabled:pointer-events-none disabled:opacity-50',
          )}
        />
      ))}
    </SliderPrimitive.Root>
  );
}

export { Slider };
