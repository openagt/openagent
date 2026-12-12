import { useMemo, useRef } from 'react'

// What this page did to a design, in the order done: a drawing made, moved or deleted, an edit by
// hand (words typed over, a look set, a thing moved, a link's address), a board deleted. ⌘Z takes
// back the last of them, whatever it was, and ⇧⌘Z does it again, as a design tool's one history
// does. Each page has its own: what someone else did is theirs to take back.

/** One thing done, and how it is taken back and done again. */
export interface Step {
  undo(): void | Promise<void>
  redo(): void | Promise<void>
}

export interface History {
  /** Something was just done: the last step now, and nothing left to do again. */
  did(step: Step): void
  /** Take back the last step done; false when there is none. */
  undo(): boolean
  /** Do again the last step taken back; false when there is none. */
  redo(): boolean
}

export function useHistory(): History {
  const done = useRef<Step[]>([])
  const undone = useRef<Step[]>([])
  // One after the other: a step that takes time (it asks a board, and writes its file) is over
  // before the next one starts. One that takes none, with none before it still going, is done at once.
  const running = useRef<Promise<void>>(Promise.resolve())
  const going = useRef(0)
  return useMemo(() => {
    const run = (act: () => void | Promise<void>) => {
      const over = (step: Promise<void>) => {
        going.current++
        running.current = step.catch(() => {}).finally(() => void going.current--)
      }
      if (going.current > 0) return over(running.current.then(act))
      const step = act()
      if (step instanceof Promise) over(step)
    }
    return {
      did(step) {
        done.current.push(step)
        undone.current = []
      },
      undo() {
        const step = done.current.pop()
        if (!step) return false
        undone.current.push(step)
        run(() => step.undo())
        return true
      },
      redo() {
        const step = undone.current.pop()
        if (!step) return false
        done.current.push(step)
        run(() => step.redo())
        return true
      },
    }
  }, [])
}
