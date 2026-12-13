import { isBoardFile, isPageId } from '../../src/design.js'

// The boards' states in a design's address (`?view=page.html:a-240-dark`): what a board said last,
// so Copy link opens the same view, and the board starts in it on load. And which board the
// address shows: one alone (`?board=a.html`, filling the view or fitted in it by `&size=`, played
// by `&play=1`), or the one selected on the canvas (`?selected=a.html`). And which page of the
// design is open (`?page=flow`).

/** The states an address's query keeps, by board. */
export function statesOf(search: string): Record<string, string> {
  const states: Record<string, string> = {}
  for (const view of new URLSearchParams(search).getAll('view')) {
    const at = view.indexOf(':')
    if (at > 0 && at < view.length - 1) states[view.slice(0, at)] = view.slice(at + 1)
  }
  return states
}

/** A query with `states` in place of the ones it kept, the rest of it as it was. */
export function withStates(search: string, states: Readonly<Record<string, string>>): string {
  const query = new URLSearchParams(search)
  query.delete('view')
  for (const [file, state] of Object.entries(states)) query.append('view', `${file}:${state}`)
  return query.toString()
}

/** How a board shown alone is sized: as wide as the view, or all of it in the view. */
export type AloneSize = 'fill' | 'fit'

/** Which board a design's page shows: one alone, and how it is sized; or the one selected on the canvas. */
export interface BoardView {
  /** The board shown alone, by its file. */
  board?: string
  /** How the board alone is sized, when not the way its kind is by itself (a page fills, a fixed board fits). */
  size?: AloneSize
  /** The board alone is played: its presses are its own, a link goes to its board. */
  play?: true
  /** The board selected on the canvas, by its file. */
  selected?: string
}

/** The board an address's query shows, checked: a link is anyone's. */
export function boardViewOf(search: string): BoardView {
  const query = new URLSearchParams(search)
  const file = (key: string) => {
    const value = query.get(key)
    return value !== null && isBoardFile(value) ? value : undefined
  }
  const [board, selected, size] = [file('board'), file('selected'), query.get('size')]
  return {
    ...(board !== undefined ? { board } : {}),
    ...(board !== undefined && (size === 'fill' || size === 'fit') ? { size } : {}),
    ...(board !== undefined && query.get('play') === '1' ? { play: true as const } : {}),
    ...(board === undefined && selected !== undefined ? { selected } : {}),
  }
}

/** A query with `view` in place of the board it showed, the rest of it as it was. */
export function withBoardView(search: string, view: BoardView): string {
  const query = new URLSearchParams(search)
  for (const key of ['board', 'size', 'play', 'selected']) query.delete(key)
  if (view.board !== undefined) {
    query.set('board', view.board)
    if (view.size !== undefined) query.set('size', view.size)
    if (view.play) query.set('play', '1')
  } else if (view.selected !== undefined) query.set('selected', view.selected)
  return query.toString()
}

/** The page of the design an address's query opens, by its id, checked: a link is anyone's. */
export function pageIn(search: string): string | undefined {
  const id = new URLSearchParams(search).get('page')
  return isPageId(id) ? id : undefined
}

/** A query with `page` in place of the page it opened, the rest of it as it was. */
export function withPage(search: string, page: string | undefined): string {
  const query = new URLSearchParams(search)
  if (page === undefined) query.delete('page')
  else query.set('page', page)
  return query.toString()
}
