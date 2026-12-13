import { createContext, useContext } from 'react'
import type { Board } from '../../src/design.js'

// The boards an answer of the agent's names, as links, as claude.ai's canvas makes them: a board's
// title, or its file, in the words is pressed to go to that board on the canvas. The canvas gives
// the way there to what it shows (a thread, an answer said at its foot, the asks), and so does the
// page for what stands beside the canvas.

/** A piece of an answer's words: words, or a board named. */
export type Piece = { words: string } | { board: string; words: string }

/**
 * An answer's words cut at each board they name, by its whole title or its file, the longest name
 * first ("Landing page phone" before "Landing page"), letter for letter, never inside a word.
 */
export function piecesOf(text: string, boards: readonly Pick<Board, 'file' | 'title'>[]): Piece[] {
  const names = boards
    .flatMap(board => [board.title, board.file].map(name => ({ name, file: board.file })))
    .filter(each => each.name.trim().length >= 2)
    .sort((a, b) => b.name.length - a.name.length)
  if (names.length === 0) return [{ words: text }]
  const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const named = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(each => escape(each.name)).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
  const pieces: Piece[] = []
  let from = 0
  for (const match of text.matchAll(named)) {
    if (match.index > from) pieces.push({ words: text.slice(from, match.index) })
    pieces.push({ board: names.find(each => each.name === match[0])!.file, words: match[0] })
    from = match.index + match[0].length
  }
  if (from < text.length) pieces.push({ words: text.slice(from) })
  return pieces
}

/** The design's boards, and the way to one: what makes a board named in an answer a link. */
export interface BoardLinks {
  boards: readonly Pick<Board, 'file' | 'title'>[]
  go: (file: string) => void
}

export const BoardLinksContext = createContext<BoardLinks | undefined>(undefined)

export const useBoardLinks = (): BoardLinks | undefined => useContext(BoardLinksContext)
