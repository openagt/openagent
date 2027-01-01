import type { AnyDiaryLine, SessionCard } from '@openagt/sessions'
import { sameLogin } from '@openagt/team'
import { reportedBy } from './reported-by.js'

// Which session opened an issue, a pull request or a discussion that one of OpenAgent's accounts opened: it hears every
// comment there, as whoever opens one does (#3035). `github open` leaves the session on its record and its link in the
// text; `gh`, which opens every issue and discussion, leaves nothing: the session's log tells then.

/** How far GitHub's clock and this computer's may differ. */
const CLOCKS_MS = 2 * 60_000

/** How long after a thread was opened the log of the session that opened it names it at the latest: its agent reads the address back at once, within 8 seconds in every log measured (#3035). */
const NAMED_WITHIN_MS = 60_000

/** Whether `account` opened a thread itself, by its opener's login and its text: not a report the dashboard posted as it for a person, which is that person's. */
export const openedBy = (account: string, opener: string | undefined, text: string): boolean => opener !== undefined && sameLogin(opener, account) && reportedBy(text) === undefined

/** A session's address, its session's id at its end. */
const SESSION = /\]\(([^)\s]*\/(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z))\)/g

/** The sessions a comment or a pull request of OpenAgent's names as the one that wrote it: its first line links its session's page (`github comment`, `github open`). */
export function sessionsLinked(body: string): { session: string; url: string }[] {
  return [...(body.split('\n')[0] ?? '').matchAll(SESSION)].map(found => ({ session: found[2]!, url: found[1]! }))
}

/** Whether every one of `links` opens on the dashboard at `dashboard`, this computer's: none is another computer's session, which hears the thread there. */
export const allHere = (links: readonly { url: string }[], dashboard: string): boolean => links.every(link => link.url.startsWith(`${dashboard}/`))

/**
 * The session of `sessions` that opened the thread at one of `addresses` (GitHub has two for an
 * organization's discussion) by its log: of those at work when it was opened, the one whose agent
 * named its address first, right after. What a session was told does not count: a person may give any
 * session the address.
 */
export async function openerOf<R extends { card: SessionCard }>(addresses: readonly string[], openedAt: string, sessions: readonly R[], diary: (session: R) => Promise<readonly AnyDiaryLine[]>): Promise<R | undefined> {
  const opened = Date.parse(openedAt)
  const atWork = sessions.filter(({ card }) => Date.parse(card.startedAt) <= opened + CLOCKS_MS && (card.status === 'running' || card.endedAt === undefined || Date.parse(card.endedAt) >= opened - CLOCKS_MS))
  const named = await Promise.all(atWork.map(async session => ({ session, at: namedAt(await diary(session).catch(() => []), addresses) })))
  return named.filter(({ at }) => at <= opened + NAMED_WITHIN_MS).sort((a, b) => a.at - b.at)[0]?.session
}

/** The lines of a session's log that are its agent's: what it wrote, what it called, and what the call gave back. */
const AGENTS_LINES = new Set(['said', 'action', 'output'])

/** When a session's agent first named one of `addresses`, by its log; never: infinity. */
function namedAt(diary: readonly AnyDiaryLine[], addresses: readonly string[]): number {
  // Not `/pull/2` in `/pull/20`.
  const address = new RegExp(`(?:${addresses.map(one => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?!\\d)`, 'i')
  const line = diary.find(line => AGENTS_LINES.has(line.kind) && typeof line['at'] === 'string' && address.test(JSON.stringify(line)))
  return line !== undefined ? Date.parse(line['at'] as string) : Infinity
}
