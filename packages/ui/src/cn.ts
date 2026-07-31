import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Merge Tailwind classes so a caller's `className` always wins over a
 * component's defaults, instead of both ending up in the class list and the
 * cascade deciding at random.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
