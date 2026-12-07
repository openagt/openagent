import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** shadcn's class combiner: merge conditional classes, de-duping Tailwind conflicts. */
/** `words` with a capital first letter. */
export function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
