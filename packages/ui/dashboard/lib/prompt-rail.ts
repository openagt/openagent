import type { By } from '@openagt/agent-driver/browser'

// The jump list at the chat's left edge (#2503), as T3 Code's timeline minimap: a dash per message
// the person sent, the card of the one under the pointer with the start of the agent's answer, and a
// click that scrolls to it. The reckoning here, the drawing in `PromptRail.tsx`.

/** One message the person sent, as the list shows it: its row, its words, and the agent's last words of its turn. */
export interface RailItem {
  /** Its row's id in the chat (`data-message-id`). */
  id: string
  text: string
  /** When it was sent, and who sent it, as far as the log says. */
  sentAt?: string
  by?: By
  /** What the agent said last in the turn the message opened; none while it has said nothing. */
  answer?: string
  /** Its row is not read yet, in a long session whose chat holds only its end: the place of its line in the log, which a jump reads back to first. */
  unread?: number
}

/** A row of the chat, as the list reads it: the person's message (with `unread`, one of the lines before the chat's), the agent's words, or neither. */
export type RailRow = { id: string; sent: string; sentAt?: string; by?: By; unread?: number } | { said: string } | null

/** The list's items, in the chat's order, from its rows: each message the person sent, with the agent's last words before the next. */
export function railItems(rows: Iterable<RailRow>): RailItem[] {
  const items: RailItem[] = []
  for (const row of rows) {
    if (row === null) continue
    if ('sent' in row) {
      const { sent, ...rest } = row
      items.push({ ...rest, text: sent })
    } else if (items.length > 0) items[items.length - 1]!.answer = row.said
  }
  return items
}

/** A list of fewer is no list: one message has nothing to jump between. */
export const RAIL_MIN_ITEMS = 2

/** How far apart two dashes stand, in pixels. */
const ITEM_SPACING = 8

/** The room over the first dash and under the last, in the rail's box. */
const RAIL_PAD = 12

/** How far the jump leaves the message from the top of the view, under the page's top bar. */
export const JUMP_OFFSET = 24

/** How tall the dashes of `count` messages stand, with the room over and under them: past the rail's own height, they scroll. */
export function dashesHeight(count: number): number {
  return Math.max(0, count - 1) * ITEM_SPACING + 2 * RAIL_PAD
}

/** Where the dash of the item `index` stands, in pixels from the top of them all. */
export function dashTop(index: number): number {
  return RAIL_PAD + index * ITEM_SPACING
}

/** The item under the pointer, at `y` from the top of the dashes. */
export function itemAt(y: number, count: number): number {
  return Math.max(0, Math.min(count - 1, Math.round((y - RAIL_PAD) / ITEM_SPACING)))
}

/** How far the rail, `height` tall and scrolled to `scrolled`, scrolls for the dash `index` to be seen, with the next ones' room. */
export function scrolledTo(index: number, scrolled: number, height: number): number {
  const top = dashTop(index)
  const room = Math.min(3 * ITEM_SPACING + RAIL_PAD, height / 2)
  return Math.max(0, Math.min(Math.max(scrolled, top + room - height), top - room))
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

/** A message as the card says it: its lines, its markdown's marks out, a link by its words or a bare one short (`shortLink`). */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n?/g, '')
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
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2')
    .trim()
}

/** {@link plainText} on one line, with no heading's, quote's or list's marks. */
export function plainWords(markdown: string): string {
  return plainText(markdown)
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}
