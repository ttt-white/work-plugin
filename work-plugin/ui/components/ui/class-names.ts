// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const mergeClasses = extendTailwindMerge({
  extend: { classGroups: { 'font-size': ['text-form'] } },
});

export function cn(...inputs: ClassValue[]): string {
  return mergeClasses(clsx(inputs));
}
