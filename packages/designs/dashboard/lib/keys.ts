// The canvas's keys as this computer's keyboard writes them, for the words that name one: a Mac's signs, the keys' names
// elsewhere.

import { MOD_KEY } from '@openagt/ui/module'

const MAC = MOD_KEY === '⌘'

/** `key` held with ⌘, which is Ctrl on any other computer. */
export const withMod = (key: string): string => (MAC ? `⌘${key}` : `Ctrl+${key}`)

/** `key` held with Shift. */
export const withShift = (key: string): string => (MAC ? `⇧${key}` : `Shift+${key}`)

/** The key that deletes what is picked. */
export const DELETE_KEY = MAC ? '⌫' : 'Del'
