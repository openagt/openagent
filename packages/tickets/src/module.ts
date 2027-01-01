// The rules of the package's dashboard module (`../dashboard/`), kept apart from React so they
// are unit-tested like the rest of the package: the sentences the pages start agents with, how a
// page finds the agent behind a claim or a plan, how the module's URL reads, what a ticket is as
// a link, and which lane of the Overview card a ticket sits in.
import { TICKETS_DIR, isTicketFile, nameInTickets, queuePriorityForTicket, ticketOfPlan, ticketPlanName } from './names.js'
import type { ShownTicket, Ticket, TicketDetail, TicketsMeta } from './tickets.js'

export type { ShownTicket, Ticket, TicketDetail, TicketsMeta }

/** The prompt behind "Update tickets": the project's `update-tickets` command, which brings the tickets in line with the issue tracker. One wording for every surface that offers it. */
export const UPDATE_TICKETS_PROMPT = '/update-tickets'

/** The UI part's action that fixes "Populate the tickets" (`attention.fix`): "Update tickets", run in the project the item names. */
export const POPULATE_ACTION = 'update-tickets'

/** The id of "Populate the tickets", naming the project its fix runs in. */
export function populateId(projectId: string): string {
  return `populate:${projectId}`
}

/** The project an item of "Populate the tickets" names, by its id; none for any other id. */
export function populatedProject(id: string | undefined): string | undefined {
  return id?.startsWith('populate:') ? id.slice('populate:'.length) || undefined : undefined
}

/**
 * The ask for one ticket's plan: `Create tickets/<stem>.plan.md`. The one wording for plan work
 * wherever the module asks for it — the sentence the plan column starts an agent with, and the
 * text a plan is queued as — so a queued copy is recognizable by exact text and the agent that
 * wrote a plan is found by it.
 */
export function planTicketPrompt(file: string): string {
  return `Create ${planPath(file)}`
}

/** The prompt the start column fires a session with: work on this one ticket, nothing else. */
export function workOnTicketPrompt(file: string): string {
  return `Work on ${TICKETS_DIR}/${file}. Do not start any other ticket.`
}

/** The longest a session's name is: as long as a name a small model gives a session may be, about what a list row shows. */
export const SESSION_NAME_MAX = 60

/** A clause's end in a title: a comma, a semicolon, a colon, a dash between words, or a bracket. */
const CLAUSE_END = /\s*(?:[,;:(—–]|\s-\s)/g

/**
 * What a session started on a ticket is called: the ticket's own title. Its prompt names the
 * ticket by its file ({@link workOnTicketPrompt}), and a name made of that read as a file name
 * ("Work on ticket callers next words"), so the Start gives the session this one. A title too long for
 * a row is cut after its longest first clauses that fit ("Sessions leave processes and files
 * behind, and nothing shows them" is "Sessions leave processes and files behind"), or, with no such
 * clause of three words or more, after its last word that fits, with an ellipsis.
 */
export function ticketSessionName(title: string): string {
  const whole = title.replace(/\s+/g, ' ').trim().replace(/\.$/, '')
  if (whole.length <= SESSION_NAME_MAX) return whole
  const clause = [...whole.matchAll(CLAUSE_END)].map(end => end.index).filter(at => at <= SESSION_NAME_MAX).at(-1)
  if (clause !== undefined && whole.slice(0, clause).split(' ').length >= 3) return whole.slice(0, clause)
  const space = whole.lastIndexOf(' ', SESSION_NAME_MAX - 1)
  return `${whole.slice(0, space > 0 ? space : SESSION_NAME_MAX - 1)}…`
}

/** A ticket's text below its `# ` title, which its page shows apart, as it shows the keys above the title; all of it when it has no title. */
export function ticketBody(content: string): string {
  const lines = content.split('\n')
  const titleAt = lines.findIndex(line => line.startsWith('# '))
  return titleAt === -1 ? content : lines.slice(titleAt + 1).join('\n')
}

/** A ticket's plan, repo-relative: `tickets/<stem>.plan.md`, shown beside the way back on the plan page. */
export function planPath(file: string): string {
  return `${TICKETS_DIR}/${ticketPlanName(file)}`
}

/** A session as the dashboard names it to the module: OpenAgent's `ModuleSession`, by structure. */
export interface SessionLike {
  id: string
  name?: string
  ask?: string
  status: string
  startedAt: string
}

/**
 * The agent that wrote a ticket's plan: the newest whose ask names that plan — the
 * {@link planTicketPrompt} sentence, as the plan column starts it and as a queued plan ask carries
 * it. The plan file carries no marker, so the link is made from the dashboard's sessions instead. A
 * plan written by a session whose ask never named it is not attributed.
 */
export function planSessionFor<A extends SessionLike>(sessions: readonly A[], file: string): A | undefined {
  const ask = planTicketPrompt(file)
  return sessions.filter(session => session.ask?.includes(ask)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
}

/**
 * The agent that worked a ticket, as far as its sessions say: the newest whose ask names the ticket's
 * file — the start column's ask, or a queued entry linking it, started from the queue's page. A
 * session the scheduler took off the queue was asked `/work-queue`, and is found only while it holds
 * the ticket's claim ({@link holderSession}).
 */
export function workSessionFor<A extends SessionLike>(sessions: readonly A[], file: string): A | undefined {
  const named = `${TICKETS_DIR}/${file}`
  return sessions.filter(session => session.ask !== undefined && mentions(session.ask, named)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
}

/** Whether `text` names `path` itself, not a longer path it begins (`tickets/a.md` in `tickets/a.md.bak`). */
function mentions(text: string, path: string): boolean {
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    // A full stop ends a sentence, unless a name goes on after it (`.bak`).
    const after = text.slice(at + path.length, at + path.length + 2)
    if (!/^[\w-]/.test(after) && !/^\.\w/.test(after)) return true
  }
  return false
}

/**
 * A plan's text as a page shows it, under its own heading: without the lines above its title
 * (`Effort:`, `Uncertainty:`, `Outdated:`, which the page shows as facts) and without the
 * `# [Plan] …` title itself, which only repeats the ticket's.
 */
export function planBody(plan: string): string {
  const lines = plan.replace(/\r\n/g, '\n').split('\n')
  const at = lines.findIndex(line => line.startsWith('# '))
  const head = at < 0 ? [] : lines.slice(0, at)
  // Only a head of `key: value` lines is a preamble; anything else above the title is kept.
  if (at < 0 || head.some(line => line.trim() !== '' && !/^[A-Za-z]+:\s/.test(line))) return plan.trim()
  return lines.slice(at + 1).join('\n').trim()
}

/**
 * The agent a claim names, when the lock's holder is one of the project's sessions: a lock names an
 * session id — the same id the session's checkout is named with — so a claim a session made resolves to the
 * session's page and its session name; any other holder (another computer's, a branch name) is shown
 * as written by the caller.
 */
export function holderSession<A extends SessionLike>(sessions: readonly A[], lockedBy: string | undefined): A | undefined {
  return lockedBy === undefined ? undefined : sessions.find(session => session.id === lockedBy)
}

/** The session behind a claim, as a page names it: its id and, once the session has one, its name. */
export interface HoldingSession {
  id: string
  name?: string
}

/** The ticket with the session its claim names ({@link holderSession}), when that session is one of the project's; else as it is. */
export function withHolder<T extends object>(ticket: T, session: HoldingSession | undefined): T & { lockedBySession?: HoldingSession } {
  return session ? { ...ticket, lockedBySession: session } : ticket
}

/** How a claim stands, told by the session holding it: see {@link claimState}. */
export type ClaimState = 'working' | 'stale'

/**
 * How a claim stands, by the status of the session holding it (`undefined` when no session of the
 * project's holds it): `working` while that session is at it, or stopped on a question to the
 * person; `stale` when it stopped, failed or ended, or there is no such session — a claim held for
 * nobody, which nothing lifts but a person.
 */
export function claimState(holderStatus: string | undefined): ClaimState {
  if (holderStatus === 'running' || holderStatus === 'waiting') return 'working'
  return 'stale'
}

/** Where the module's URL points: the list of tickets, a new ticket, one ticket, or its plan. */
export type ModuleRoute =
  | { view: 'list' }
  | { view: 'new'; projectId: string }
  | { view: 'ticket'; projectId: string; file: string }
  | { view: 'plan'; projectId: string; file: string }
  | { view: 'unknown' }

/** The segment of a new ticket's page: never a ticket's filename, which ends in `.md`. */
export const NEW_TICKET = 'new'

/**
 * The module's page from the project the address starts with, if any, and the URL segments after
 * its own: none is the list; a ticket filename in a project is that ticket's page (the dashboard's
 * link convention: `tickets/<file>` in a project opens `/<project>/tickets/<file>`); `plan` after it
 * is the ticket's plan; `new` in a project is a new ticket's page. A ticket with no project, a
 * filename that is not a ticket's, or anything longer, names nothing.
 */
export function routeOf(projectId: string | null, path: readonly string[]): ModuleRoute {
  const [file, plan, ...rest] = path
  if (file === undefined) return { view: 'list' }
  if (file === NEW_TICKET && plan === undefined) return projectId === null ? { view: 'unknown' } : { view: 'new', projectId }
  if (projectId === null || !isTicketFile(file) || rest.length > 0) return { view: 'unknown' }
  if (plan === undefined) return { view: 'ticket', projectId, file }
  return plan === 'plan' ? { view: 'plan', projectId, file } : { view: 'unknown' }
}

/** What a path under the tickets directory is called, for a page that shows the path: OpenAgent's `UiFileName`, by structure. */
export interface NamedPath {
  title: string
  /** The path opened for it, when it is not the path itself. */
  href?: string
  /** The ask for what it names, once it is there already, and what an entry asking just that is called: a plan already written, whose ask to write it is left over. */
  done?: { ask: string; title: string }
}

/**
 * What each of `paths` is called, by the tickets read: a ticket's file is its title; a
 * ticket's plan file (`tickets/<stem>.plan.md`) is "Plan: " and the ticket's title, and opens the
 * ticket, since an entry that names a plan is often the ask to write it. A plan the ticket already
 * has, and not outdated, has its ask ({@link planTicketPrompt}) done: an entry asking it again is
 * left over, and only that one says the plan is written already; any other entry naming the plan is
 * still work, and is called the plan's plain name. A path that is no
 * ticket's, or whose ticket is not among them (deleted), has no name.
 */
export function namesOf(paths: readonly string[], tickets: readonly { file: string; title: string; planned?: boolean; outdated?: true }[]): Record<string, NamedPath> {
  const byFile = new Map(tickets.map(ticket => [ticket.file, ticket]))
  const named: Record<string, NamedPath> = {}
  for (const path of paths) {
    const file = nameInTickets(path)
    if (file === undefined) continue
    const listed = byFile.get(file)
    if (listed !== undefined) {
      named[path] = { title: listed.title }
      continue
    }
    const ticket = ticketOfPlan(file)
    const planned = ticket === undefined ? undefined : byFile.get(ticket)
    if (ticket !== undefined && planned !== undefined) {
      const written = planned.planned === true && planned.outdated !== true
      const title = `Plan: ${planned.title}`
      named[path] = { title, href: `${TICKETS_DIR}/${ticket}`, ...(written ? { done: { ask: planTicketPrompt(ticket), title: `${title} · already written` } } : {}) }
    }
  }
  return named
}

/** The tickets `paths` name, by their file or their plan's, that `tickets` does not list: closed, or gone. */
export function unlistedOf(paths: readonly string[], tickets: readonly { file: string }[]): string[] {
  const listed = new Set(tickets.map(ticket => ticket.file))
  const files = paths.map(nameInTickets).flatMap(file => (file === undefined ? [] : [ticketOfPlan(file) ?? file]))
  return [...new Set(files)].filter(file => !listed.has(file))
}

/** A ticket, or the ask for its plan, as a link: what "Add to queue" puts on the queue. */
export interface TicketAsLink {
  text: string
  href?: string
}

/** The fields of a ticket a link is made from. */
export interface LinkableTicket {
  file: string
  title: string
}

/**
 * The ticket itself as a link: its title, pointing at its file. An action on this link names the
 * ticket, so whatever is written links back.
 */
export function ticketLink(ticket: LinkableTicket): TicketAsLink {
  return { text: ticket.title, href: `${TICKETS_DIR}/${ticket.file}` }
}

/**
 * The ask for the ticket's plan as a link with no target: the plain sentence `Create
 * tickets/<stem>.plan.md`. Deliberately not a link to the ticket: a
 * leading link to a ticket reads everywhere as "this ticket is queued for implementation", and a
 * plan ask must not.
 */
export function planLink(ticket: LinkableTicket): TicketAsLink {
  return { text: planTicketPrompt(ticket.file) }
}

/**
 * The priority a link is queued at: what the `Priority:` of the ticket it points at, or whose plan
 * it asks for, earns on the 0–10 scale (5 when it has none or an unreadable one). None for a link to
 * anything else.
 */
export function linkPriority(link: TicketAsLink, tickets: readonly (LinkableTicket & { priority?: string | undefined })[]): number | undefined {
  const ticket = tickets.find(ticket => (link.href !== undefined ? ticketLink(ticket).href === link.href : planLink(ticket).text === link.text))
  return ticket && queuePriorityForTicket(ticket.priority)
}

/** Why no agent is started on a ticket, nor a plan for it, and no page queues it: closed, in review (a `PR:` line) or waiting (a `Waiting:` line). */
export type HeldBack = 'closed' | 'in-review' | 'waiting'

/**
 * Whether a ticket is held back from work, and why: closed, its work done or not wanted; in review, its pull request open, until the
 * tracker update closes it; waiting on something outside the work until a person removes the
 * line. The same rule the tickets skill gives an agent, so a page offers no start, no plan and
 * no queue entry the agent would refuse.
 */
export function heldBack(ticket: { closed?: unknown; pr?: unknown; waiting?: string | undefined }): HeldBack | undefined {
  if (ticket.closed) return 'closed'
  if (ticket.pr) return 'in-review'
  if (ticket.waiting) return 'waiting'
  return undefined
}

/** The three lanes of the Overview's hot-tickets card: what an agent holds, what is flagged to do soon, and what waits on a person. */
export type HotLane = 'claimed' | 'high-priority' | 'waiting'

/** Where the ticket format's 0-10 scale starts reading as high: the Overview's lane, and the list's "High" filter. */
export const HIGH_PRIORITY_FLOOR = 7

/**
 * Whether a `Priority:` value reads as "do this soon": the format's own scale (`10` acts
 * immediately, `0` only if capacity), so 7 and up qualify. Not the P0/P1 convention, whose
 * low-numbers-first reading is not this format; a word (`high`, `urgent`) is not read either.
 */
export function isHighPriority(priority: string | undefined): boolean {
  const n = Number.parseInt(priority ?? '', 10)
  return !Number.isNaN(n) && n >= HIGH_PRIORITY_FLOOR
}

/**
 * A ticket's lane on the hot-tickets card, or null when it is in neither: claimed, an agent holds
 * it (planning it or implementing it); high-priority, nobody holds it but its priority is high,
 * what a person would likely start next, so never one in review or waiting; waiting, a
 * `Waiting:` line at any priority, since only a person removes it once the wait is over and
 * nothing else reminds them. A claim outranks both: work under way is the fact. Everything else is left off the card, which is a shortlist, not the backlog.
 */
export function hotLane(ticket: { locked?: boolean | undefined; priority?: string | undefined; pr?: unknown; waiting?: string | undefined }): HotLane | null {
  if (ticket.locked) return 'claimed'
  if (ticket.waiting) return 'waiting'
  if (isHighPriority(ticket.priority) && !heldBack(ticket)) return 'high-priority'
  return null
}
