import type { ComponentProps } from 'react'
import type { Badge } from '@openagt/util-ui-elements'
import type { Design, DesignRead } from '../../src/design.js'
import { boardShort } from '../../src/design.js'

/** The tones of the dashboard's status words. */
type BadgeTone = NonNullable<ComponentProps<typeof Badge>['tone']>

// How the module says a design in words, the same on its card, its page, its pane and the chat's card.

/** Who asked, as the card says it: a login with its @, a name as it is. */
export function askedWords(asked: string | undefined): string | undefined {
  if (asked === undefined) return undefined
  return /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(asked) ? `@${asked}` : asked
}

/** The colour of a design's badge, by where it stands. */
export function statusTone(design: Pick<Design, 'status'>): BadgeTone {
  return design.status === 'picked' ? 'success' : design.status === 'built' ? 'neutral' : 'info'
}

/** The board a session is writing now, while it works: the first its design lists that is not written yet. */
export function writingBoard(read: Pick<DesignRead, 'design' | 'written'>): Design['boards'][number] | undefined {
  return read.design?.boards.find(board => read.written[board.file] === undefined)
}

/** How far a design is written, in words: "4 boards", or "3 of 4 boards · writing D" while its session works on it. */
export function boardsWords(read: Pick<DesignRead, 'design' | 'written'>, working: boolean): string {
  const boards = read.design?.boards ?? []
  const written = boards.filter(board => read.written[board.file] !== undefined).length
  const count = (n: number) => `${n} board${n === 1 ? '' : 's'}`
  if (written === boards.length) return count(boards.length)
  const next = writingBoard(read)
  return `${written} of ${count(boards.length)}${working && next ? ` · writing ${boardShort(next)}` : ''}`
}
