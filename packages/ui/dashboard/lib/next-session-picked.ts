import type { Again } from './use-async.js'

// A pick made for every next session of a project (a module's setting: the branch its sessions start from)
// changes what the box's other controls say of the next session: the branch its pull request goes into.
// The control that saves such a pick tells it here, and every read of what it decides listens,
// reading again the moment it is saved rather than at its next poll.

const listeners = new Set<(change: number) => void>()
let change = 0

/** Tell every read of what the picks for every next session decide that one of them was saved. */
export function tellNextSessionPicked(): void {
  change++
  for (const listener of [...listeners]) listener(change)
}

/** For a read of what a pick for every next session decides: read again each time one is saved on this page. */
export const nextSessionAgain: Again = read => {
  listeners.add(read)
  return () => void listeners.delete(read)
}
