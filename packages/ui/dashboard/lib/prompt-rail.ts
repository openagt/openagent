// The jump list at the chat's left edge (#2503), as T3 Code's timeline minimap: a dash per message
// the person sent, the card of the one under the pointer with the start of the agent's answer, and a
// click that scrolls to it. The reckoning here, the drawing in `PromptRail.tsx`.

/** One message the person sent, as the list shows it: its row, its words, and the agent's last words of its turn. */
export interface RailItem {
  /** Its row's id in the chat (`data-message-id`). */
  id: string
  text: string
  /** What the agent said last in the turn the message opened; none while it has said nothing. */
  answer?: string
  /** Its row is not read yet, in a long session whose chat holds only its end: the place of its line in the log, which a jump reads back to first. */
  unread?: number
}

/** A row of the chat, as the list reads it: the person's message (with `unread`, one of the lines before the chat's), the agent's words, or neither. */
export type RailRow = { id: string; sent: string; unread?: number } | { said: string } | null

/** The list's items, in the chat's order, from its rows: each message the person sent, with the agent's last words before the next. */
export function railItems(rows: Iterable<RailRow>): RailItem[] {
  const items: RailItem[] = []
  for (const row of rows) {
    if (row === null) continue
    if ('sent' in row) items.push({ id: row.id, text: row.sent, ...(row.unread !== undefined ? { unread: row.unread } : {}) })
    else if (items.length > 0) items[items.length - 1]!.answer = row.said
  }
  return items
}

/** A list of fewer is no list: one message has nothing to jump between. */
export const RAIL_MIN_ITEMS = 2

/** How far apart two dashes stand, in pixels, while the rail has room for all of them. */
const ITEM_SPACING = 8

/** Dashes are 2px tall: ones closer than this would run into one bar. */
const MIN_MARK_SPACING = 5

/** How far the jump leaves the message from the top of the view, under the page's top bar. */
export const JUMP_OFFSET = 24

/** The rail's height: 8px a gap, never taller than the chat leaves it. */
export function railHeight(count: number): string {
  return `min(${Math.max(1, (count - 1) * ITEM_SPACING)}px, max(4rem, calc(100% - 8rem)))`
}

/** Where the item `index` of `count` stands on the rail, in percent from its top. */
export function topPercent(index: number, count: number): number {
  if (count <= 1) return 0
  return (Math.max(0, Math.min(index, count - 1)) / (count - 1)) * 100
}

/** How many dashes a rail this tall draws: one an item while they fit, neighbours sharing one past that. */
export function markCount(count: number, height: number): number {
  if (height <= 0) return count
  return Math.min(count, Math.max(2, Math.floor(height / MIN_MARK_SPACING) + 1))
}

/** The dash the item `index` of `count` is drawn on, among `marks`. */
export function markOf(index: number, count: number, marks: number): number {
  if (marks >= count) return index
  return Math.round((index / (count - 1)) * (marks - 1))
}

/** The item under the pointer, at `y`, on a rail from `top`, `height` tall. */
export function itemAt(y: number, top: number, height: number, count: number): number | null {
  if (count <= 0 || height <= 0) return null
  if (count === 1) return 0
  const along = Math.max(0, Math.min(1, (y - top) / height))
  return Math.round(along * (count - 1))
}

/**
 * The message being read: the first whose row is in view, else the one whose turn is, the last
 * that starts above the view. `tops` are the rows' tops and `bottom` the view's, in the same frame.
 */
export function currentItem(tops: readonly number[], viewTop: number, viewBottom: number): number | null {
  let before: number | null = null
  for (const [index, top] of tops.entries()) {
    if (top >= viewTop) return top < viewBottom ? index : before
    before = index
  }
  return before
}

/** Whether the turn the item `index` opens, from its row to the next message's, is in the view. */
export function turnInView(tops: readonly number[], index: number, viewTop: number, viewBottom: number, end: number): boolean {
  const top = tops[index]!
  const next = tops[index + 1] ?? end
  return top < viewBottom && next > viewTop
}

/** A bare link as the card says it, at most this long: a full address would take one of its three lines. */
const LINK_CHARS = 32

/**
 * A bare link as the card says it: a pull request, an issue or a merge request by its number (`#2511`, `!12`), a
 * commit by its short hash, anything else by its site and path, the path's middle left out where it is long.
 */
export function shortLink(url: string): string {
  let address: URL
  try {
    address = new URL(url)
  } catch {
    return url
  }
  const path = address.pathname.replace(/\/+$/, '')
  const numbered = /\/(?:pulls?|issues|-\/merge_requests)\/(\d+)$/.exec(path)
  if (numbered) return `${path.includes('merge_requests') ? '!' : '#'}${numbered[1]}`
  const commit = /\/commits?\/([0-9a-f]{7,40})$/i.exec(path)
  if (commit) return commit[1]!.slice(0, 7)
  const site = address.hostname.replace(/^www\./, '')
  const whole = `${site}${path}`
  if (whole.length <= LINK_CHARS) return whole
  const last = path.slice(path.lastIndexOf('/') + 1)
  return `${site}/…/${last.length > LINK_CHARS ? `${last.slice(0, LINK_CHARS - 1)}…` : last}`
}

/** The words of a message or an answer as the card says them: its markdown's marks out, a link by its words or a bare one short (`shortLink`), one line. */
export function plainWords(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // A link an answer's start cuts off before its address ends.
    .replace(/!?\[([^\]]*)\]\([^)]*$/, '$1')
    // Bare, or in angle brackets; the stop after one is the sentence's.
    .replace(/<?\bhttps?:\/\/[^\s<>()[\]]+>?/g, link => {
      const url = link.replace(/^<|>$/g, '')
      const trail = /[.,;:!?'"]+$/.exec(url)?.[0] ?? ''
      return shortLink(url.slice(0, url.length - trail.length)) + trail
    })
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}
