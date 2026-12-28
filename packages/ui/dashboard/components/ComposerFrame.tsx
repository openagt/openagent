import { createContext } from 'react'
import { Skeleton } from './ui/skeleton.js'
import { Slot } from './ui/slot.js'

// What a page lays out for its message box (Composer) before the box is there: its shape, and where its notes go.

/**
 * The box while the page it stands on is read: a {@link Slot}'s shape at the three bands' heights,
 * the box's corner on the middle one, and nothing in them, so the box takes its place without
 * moving anything.
 */
export function ComposerShape() {
  return (
    <Slot of={{ value: null, state: 'unknown' }} shape={<div><div className="mb-1 h-8" /><Skeleton className="h-11 rounded-box" /><div className="mt-1 h-8" /></div>}>
      {() => null}
    </Slot>
  )
}

/**
 * Where a page lays the box's notes, over itself above the box, when the box cannot: a session's
 * box is in a bar that scrolls inside itself, which would cut them (ChatPane). Elsewhere they lie
 * right above the box.
 */
export const BoxNotes = createContext<HTMLElement | null>(null)
