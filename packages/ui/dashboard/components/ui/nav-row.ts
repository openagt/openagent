import { cn } from '../../lib/utils.js'

/**
 * A row of navigation, the sidebar's and the Settings list's, as Claude Code's: 32 high (44 on a phone), 2 apart,
 * its corners 8, its icon on the row's axis, 8 in from the row's fill and so 16 from the column's edge, its name
 * 8 after the icon (ui/look/spacing.md 3). The picked row is filled with the text's colour at 8% and its icon is in the text's
 * colour; a row under the pointer at 4%, so the two are told apart at a glance; the weight never changes.
 */
export function navRowClass(active: boolean): string {
  return cn(
    'focus-ring flex w-full items-center gap-2 rounded-lg px-2 text-sm font-normal transition-colors md:h-8 max-md:h-11 [&>svg]:size-4 [&>svg]:shrink-0',
    // In light, as Discord's channels: a row is a cool grey until the pointer is on it or it is the page shown (his ask, 12-02).
    active ? 'bg-foreground/8 text-foreground [&>svg]:text-foreground' : 'text-muted-foreground hover:bg-foreground/4 hover:text-foreground active:bg-foreground/8 dark:text-foreground [&>svg]:text-muted-foreground',
  )
}
