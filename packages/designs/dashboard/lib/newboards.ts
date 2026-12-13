import { useEffect, useRef, useState } from 'react'
import type { Board } from '../../src/design.js'
import type { Box, View } from './viewport.js'

// The boards that came while the canvas is open: the agent adds one, and it may land out of the
// view, which stays where the person put it. The canvas counts them until each is seen, in a pill
// that goes to them. Apart from the canvas, so it is tested alone.

/**
 * Whether a box of the canvas shows through a view on a screen `width` by `height`: half of it or
 * more; of one bigger than the screen, half of the screen.
 */
export function showsIn(box: Box, view: View, width: number, height: number): boolean {
  const [left, top, w, h] = [box.x * view.scale + view.x, box.y * view.scale + view.y, box.w * view.scale, box.h * view.scale]
  const shown = Math.max(0, Math.min(left + w, width) - Math.max(left, 0)) * Math.max(0, Math.min(top + h, height) - Math.max(top, 0))
  return shown > 0 && shown >= Math.min(w * h, width * height) / 2
}

/** Which way a box is from the middle of the screen, as an arrow points to it. */
export function wayTo(box: Box, view: View, width: number, height: number): 'left' | 'right' | 'up' | 'down' {
  const dx = (box.x + box.w / 2) * view.scale + view.x - width / 2
  const dy = (box.y + box.h / 2) * view.scale + view.y - height / 2
  return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down'
}

export interface NewBoards {
  /** The boards that came since the design was opened and were not seen yet, by their files, the first to come first. */
  fresh: readonly string[]
  /** These were seen, or let go of. */
  seen(files: readonly string[]): void
  /** A board this page's person made (a copy): no news to them. */
  own(file: string): void
}

/**
 * The boards a design got since it was shown (`key` names the design shown): none of those it had
 * when first read.
 */
export function useNewBoards(boards: readonly Pick<Board, 'file'>[], key: string): NewBoards {
  const [fresh, setFresh] = useState<readonly string[]>([])
  // The boards known of, and of which design.
  const known = useRef<{ key: string; files: Set<string> } | null>(null)
  const files = boards.map(board => board.file)
  useEffect(() => {
    const was = known.current?.key === key ? known.current.files : null
    known.current = { key, files: new Set([...(was ?? []), ...files]) }
    // A board deleted since is no news either.
    setFresh(fresh => {
      const next = was === null ? [] : [...fresh.filter(file => files.includes(file)), ...files.filter(file => !was.has(file))]
      return next.length === fresh.length && next.every((file, at) => file === fresh[at]) ? fresh : next
    })
    // `files`, joined, says all of `boards` that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, files.join('/')])
  const seen = (gone: readonly string[]) => setFresh(fresh => (fresh.some(file => gone.includes(file)) ? fresh.filter(file => !gone.includes(file)) : fresh))
  return {
    fresh,
    seen,
    own: file => {
      if (known.current?.key === key) known.current.files.add(file)
      seen([file])
    },
  }
}
