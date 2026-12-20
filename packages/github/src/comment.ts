import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { GhRunner } from './gh.js'

/**
 * A comment on an issue's, a pull request's or a discussion's thread: how an agent a row woke
 * answers there (#2042, #2631). Asked of GitHub's REST API through `gh`, in the repository the
 * working directory is in; a discussion's comment of its GraphQL API, which alone writes one.
 *
 * It opens with what wrote it: the coding agent's logo, the model and how hard it thought, as the
 * agent's run record says, found through the log path its runner hands the agent (`AGENT_DIARY`),
 * then a link to the run's session on the dashboard, where its reader follows it up.
 * An agent with no run record behind it is said with the 🤖 line. The logos are this package's
 * `assets`, at the version that wrote the comment, as the npm registry serves them through
 * jsDelivr: a comment keeps its pictures however the package changes later.
 */

/**
 * The line every comment this command writes ends with, hidden from readers: what an agent
 * writes here is posted with a person's account, and github-auto-reply must never count it as theirs.
 */
export const COMMENT_MARK = '<!-- openagent -->'

/** A line `Ticket: tickets/<file>` of a comment's text, `<file>` its group. */
const TICKET_LINE = /^\s*Ticket:\s+tickets\/(\S+?\.md)\s*$/gim

/**
 * The tickets a comment names with its lines `Ticket: tickets/<file>`, which its first line links
 * to their pages, as a pull request's links the tickets it closes: an agent that answered a new
 * issue with a ticket made names it so (#2588). A comment closes none, so its `Closes` lines link nothing.
 */
export function ticketsOfComment(body: string): Set<string> {
  const named = new Set<string>()
  for (const [, file] of body.matchAll(TICKET_LINE)) named.add(file!)
  return named
}

/**
 * `body` without its lines `Ticket: tickets/<file>` for the tickets of `linked`, which its first line
 * links: whoever opened the issue cannot open a ticket's path, and the link says it once. The whole
 * `body` when nothing else is left.
 */
export function withoutTicketLines(body: string, linked: ReadonlySet<string>): string {
  const left = body.replace(TICKET_LINE, (line, file: string) => (linked.has(file) ? '' : line)).replace(/\n{3,}/g, '\n\n').trim()
  return left === '' ? body : left
}

/** Where the agent's runner put its log: its run record is beside it. */
export const DIARY_ENV = 'AGENT_DIARY'

/**
 * Where this package's pictures are served from: the repository's main branch, through jsDelivr,
 * which serves them as images. Not this package's version on npm: a version nobody published
 * answered 404, and every comment showed a broken picture.
 */
export const ASSETS_URL = 'https://cdn.jsdelivr.net/gh/openagt/openagent@main/packages/github/assets'

/** The coding agents' logos, by the id a run record names them by. */
const LOGOS: Record<string, string> = {
  'claude-code': `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code">`,
  codex: `<picture><source media="(prefers-color-scheme: dark)" srcset="${ASSETS_URL}/codex-dark.svg"><img src="${ASSETS_URL}/codex-light.svg" width="16" height="16" align="top" alt="Codex"></picture>`,
}

/** What an agent with no run record, or on a coding agent with no logo, opens with. */
const AUTOMATED = '🤖 *automated*'

/**
 * Who started the run that writes: one of the scheduler's rows, an automation, by its name
 * (`work-queue`), that nobody asked for; or a person, in a session of theirs, by their GitHub
 * username on a machine shared by a team, or whose words on GitHub called for it.
 */
export type StartedBy = { automation: string } | { person: true; login?: string }

/** What wrote a comment or a request: the coding agent by the id a run record names it by, its model and its effort; its run, by its id, who started it, and the folder of the project it is in. */
export interface Writer {
  driver?: string | undefined
  model?: string | undefined
  effort?: string | undefined
  run?: string | undefined
  started?: StartedBy | undefined
  project?: string | undefined
}

/** Where a project's pages are on the dashboard at `base` (`https://experiment.tail928322.ts.net`): the project by its address there, its folder's name as its id writes it. */
export function projectUrl(base: string, projectAddress: string): string {
  return `${base}/${encodeURIComponent(projectAddress)}`
}

/** What a first line links to on the dashboard: each ticket a pull request closes, by its file, with its plan's ratings when it has them, and the session that wrote it. */
export interface Links {
  tickets?: readonly { file: string; url: string; effort?: number | undefined; uncertainty?: number | undefined }[] | undefined
  session?: string | undefined
}

/**
 * The first line of a comment or a pull request, for what `writer` says: the logo, then in
 * parentheses the model (a Claude model without its `claude-` prefix) and the effort, each when it
 * is said; the 🤖 line for no coding agent with a logo. With `links`, then each ticket it closes,
 * "Ticket" linking its page on the dashboard, followed by its plan's effort and uncertainty
 * (`(effort=1, uncertainty=1)`) when it rates them (#2642), and who started the run that wrote it, a link to its session there when it is known:
 * "Agent session" for an automation's, "@login's session", "a person's session", or "session" when who started it is not.
 */
export function bylineOf(writer: Writer | undefined, links: Links = {}): string {
  const started = writer?.started
  const origin = started === undefined ? undefined : 'automation' in started ? 'Agent session' : started.login !== undefined ? `@${started.login}'s session` : 'a person\'s session'
  const linked = (links.tickets ?? []).map(ticket => {
    const rated = [ticket.effort !== undefined ? `effort=${ticket.effort}` : undefined, ticket.uncertainty !== undefined ? `uncertainty=${ticket.uncertainty}` : undefined].filter(part => part !== undefined)
    return rated.length > 0 ? `[Ticket](${ticket.url}) (${rated.join(', ')})` : `[Ticket](${ticket.url})`
  })
  const said = links.session !== undefined ? `[${origin ?? 'session'}](${links.session})` : origin
  return [agentOf(writer), ...linked, ...(said !== undefined ? [said] : [])].join(' · ')
}

/** The coding agent's logo, then its model and its effort in parentheses, each when it is said; the 🤖 line for no coding agent with a logo. */
function agentOf(writer: Writer | undefined): string {
  const logo = writer?.driver !== undefined ? LOGOS[writer.driver] : undefined
  if (logo === undefined) return AUTOMATED
  const model = writer!.model?.replace(/^claude-/, '')
  const effort = writer!.effort !== undefined ? `${writer!.effort} effort` : undefined
  const on = [model, effort].filter(part => part !== undefined).join(', ')
  return on === '' ? logo : `${logo} (${on})`
}

/** What wrote, from the run record beside the log at `diary`, and who started the run from the log's first prompt; nothing for no log. */
export async function writerOf(diary: string | undefined): Promise<Writer | undefined> {
  if (diary === undefined || !diary.endsWith('.jsonl')) return undefined
  const [card, started] = await Promise.all([
    readFile(`${diary.slice(0, -'.jsonl'.length)}.json`, 'utf8').then(text => JSON.parse(text) as Record<string, unknown>, () => undefined),
    startedIn(diary),
  ])
  const said = (key: string) => (typeof card?.[key] === 'string' ? card[key] : undefined)
  return { driver: said('driver'), model: said('model'), effort: said('effort'), run: said('id'), started }
}

/**
 * Who started the run whose log is `diary`, as its first prompt says (`start`'s `by`): a row of
 * the scheduler, the person whose words it started the run for when it says one (the session is
 * theirs: "@brillout's session"), else a person; read up to that line alone, a long log is not read whole.
 */
export async function startedIn(diary: string): Promise<StartedBy | undefined> {
  const lines = createInterface({ input: createReadStream(diary), crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (!line.includes('"kind":"start"')) continue
      const entry = JSON.parse(line) as { kind?: unknown; by?: Record<string, unknown> }
      if (entry.kind !== 'start') continue
      const by = entry.by
      if (by?.['openagent'] === 'scheduler') {
        if (typeof by['for'] === 'string') return { person: true, login: by['for'] }
        return typeof by['row'] === 'string' ? { automation: by['row'] } : undefined
      }
      return { person: true, ...(typeof by?.['login'] === 'string' ? { login: by['login'] } : {}) }
    }
    return undefined
  } catch {
    // No log, or a line that is not one: nothing said.
    return undefined
  } finally {
    lines.close()
  }
}

/** A comment as GitHub answered it: its id and its address. */
export interface Comment {
  id: number
  url: string
}

/** What a comment says: the first line, the text, the mark. */
const bodyOf = (body: string, first: string): string => `${first}\n\n${body}\n\n${COMMENT_MARK}`

/**
 * The text of a comment as GitHub has it, `body`: what an agent wrote, without the first line and
 * the mark this command adds ({@link bodyOf}); any other comment whole.
 */
export function commentText(body: string): string {
  const trimmed = body.trim()
  if (!trimmed.endsWith(COMMENT_MARK)) return trimmed
  return trimmed.slice(0, -COMMENT_MARK.length).split('\n').slice(1).join('\n').trim()
}

/**
 * The gh command line of a new comment on issue or pull request `number`: the first line, the text,
 * the mark. With `replyTo`, a line comment of pull request `number` by its id, a reply in that line
 * comment's thread, where its reviewer reads it, instead of one in the conversation.
 */
export function commentArgs(number: number, body: string, first: string, replyTo?: number): string[] {
  const where = replyTo !== undefined ? `pulls/${number}/comments/${replyTo}/replies` : `issues/${number}/comments`
  return ['api', `repos/{owner}/{repo}/${where}`, '-f', `body=${bodyOf(body, first)}`, '--jq', '{id: .id, url: .html_url}']
}

/**
 * The gh command line of a new comment on the discussion of GitHub's id `discussion`, as
 * {@link commentArgs} says one: with `replyTo`, its top-level comment by GitHub's id, a reply in
 * that comment's thread.
 */
export function discussionCommentArgs(discussion: string, body: string, first: string, replyTo?: string): string[] {
  const mutation = 'mutation($discussion: ID!, $body: String!, $replyTo: ID) { addDiscussionComment(input: { discussionId: $discussion, body: $body, replyToId: $replyTo }) { comment { databaseId url } } }'
  return ['api', 'graphql', '-f', `query=${mutation}`, '-f', `discussion=${discussion}`, '-f', `body=${bodyOf(body, first)}`, ...(replyTo !== undefined ? ['-f', `replyTo=${replyTo}`] : []), '--jq', '.data.addDiscussionComment.comment | {id: .databaseId, url: .url}']
}

/**
 * What a comment replies to: a line comment of a pull request (`line`), a comment of a discussion
 * (`discussion`), or an id alone, which the thread it is posted on says which.
 */
export interface ReplyTo {
  id: number
  on?: 'line' | 'discussion'
}

/**
 * What `said` names to reply to: an id; a line comment's address as GitHub shows it
 * (`…/pull/7#discussion_r123`), which a woken agent is told; a discussion comment's
 * (`…/discussions/3869#discussioncomment-123`, the repository's or the organization's address).
 * None for anything else.
 */
export function replyToOf(said: string): ReplyTo | undefined {
  const trimmed = said.trim()
  const line = /^https:\/\/github\.com\/[^#\s]+\/pull\/\d+(?:\/files)?#(?:discussion_)?r(\d+)$/.exec(trimmed)
  const discussion = /^https:\/\/github\.com\/[^#\s]+\/discussions\/\d+#discussioncomment-(\d+)$/.exec(trimmed)
  const id = Number(line?.[1] ?? discussion?.[1] ?? (/^\d+$/.test(trimmed) ? trimmed : NaN))
  if (!Number.isSafeInteger(id) || id <= 0) return undefined
  return { id, ...(line !== null ? { on: 'line' as const } : discussion !== null ? { on: 'discussion' as const } : {}) }
}

/** The discussion `number` of the repository the working directory is in, by GitHub's id; none when `number` is an issue's or a pull request's (they share the numbers: GitHub answers 404), or the repository has Discussions disabled (GitHub answers 410). */
async function discussionId(cwd: string, number: number, gh: GhRunner): Promise<string | undefined> {
  try {
    return (await gh(['api', `repos/{owner}/{repo}/discussions/${number}`, '--jq', '.node_id'], cwd)).trim() || undefined
  } catch (err) {
    if (/\bHTTP (?:404|410)\b/.test(err instanceof Error ? err.message : String(err))) return undefined
    throw err
  }
}

/**
 * The comment of discussion `number` whose thread a reply to its comment `id` goes in, by GitHub's
 * id: that comment, or the one it replies to, GitHub having one level of replies.
 */
async function threadOf(cwd: string, number: number, id: number, gh: GhRunner): Promise<string> {
  const listed = await gh(['api', '--paginate', `repos/{owner}/{repo}/discussions/${number}/comments?per_page=100`, '--jq', '.[] | {id, node_id, parent_id}'], cwd)
  const comments = listed.split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as { id: number; node_id: string; parent_id: number | null })
  const comment = comments.find(one => one.id === id)
  const top = comment?.parent_id != null ? comments.find(one => one.id === comment.parent_id) : comment
  if (top === undefined) throw new Error(`discussion #${number} has no comment ${id}`)
  return top.node_id
}

/**
 * Post a comment on issue, pull request or discussion `number`, opened with `first`: on a pull
 * request, with `replyTo`, a reply to its line comment; on a discussion, a reply in the thread of
 * its comment `replyTo`. The comment as GitHub answered. Throws when GitHub cannot answer, or
 * answers no comment, or `replyTo` is a discussion's comment and `number` no discussion.
 */
export async function writeComment(cwd: string, number: number, body: string, first: string, gh: GhRunner, replyTo?: ReplyTo): Promise<Comment> {
  const discussion = replyTo?.on === 'line' ? undefined : await discussionId(cwd, number, gh)
  if (discussion === undefined && replyTo?.on === 'discussion') throw new Error(`#${number} is no discussion of this repository`)
  const args = discussion !== undefined ? discussionCommentArgs(discussion, body, first, replyTo !== undefined ? await threadOf(cwd, number, replyTo.id, gh) : undefined) : commentArgs(number, body, first, replyTo?.id)
  return commentOf(await gh(args, cwd))
}

/** The comment GitHub answered in `answer`; throws for none. */
function commentOf(answer: string): Comment {
  const comment = JSON.parse(answer) as Partial<Comment> | null
  if (typeof comment?.id !== 'number' || typeof comment.url !== 'string') throw new Error('GitHub answered no comment')
  return { id: comment.id, url: comment.url }
}

/**
 * What `said` names as a comment on an issue's or a pull request's conversation: its id, or its
 * address as `github comment` answers it (`…/pull/7#issuecomment-123`, `…/issues/7#issuecomment-123`).
 * None for anything else, such as a line comment or a discussion's comment.
 */
export function editedOf(said: string): number | undefined {
  const trimmed = said.trim()
  const address = /^https:\/\/github\.com\/[^#\s]+\/(?:pull|issues)\/\d+#issuecomment-(\d+)$/.exec(trimmed)
  const id = Number(address?.[1] ?? (/^\d+$/.test(trimmed) ? trimmed : NaN))
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

/** The gh command line that writes comment `id` of an issue's or a pull request's conversation anew: the first line, the text, the mark, as a new one has them. */
export function editArgs(id: number, body: string, first: string): string[] {
  return ['api', '-X', 'PATCH', `repos/{owner}/{repo}/issues/comments/${id}`, '-f', `body=${bodyOf(body, first)}`, '--jq', '{id: .id, url: .html_url}']
}

/**
 * Write comment `id` of an issue's or a pull request's conversation anew, opened with `first`: an
 * agent that said on its pull request that it fixes a conflict or a red check says how it ended in
 * that same comment. The comment as GitHub answered. Throws when GitHub cannot answer, or answers no comment.
 */
export async function editComment(cwd: string, id: number, body: string, first: string, gh: GhRunner): Promise<Comment> {
  return commentOf(await gh(editArgs(id, body, first), cwd))
}

/** An issue as GitHub answered it: its number and its address. */
export interface Issue {
  number: number
  url: string
}

/** The gh command line of a new issue in the repository the working directory is in: its title, and a body opened and marked as a comment's. */
export function issueArgs(title: string, body: string, first: string): string[] {
  return ['api', 'repos/{owner}/{repo}/issues', '-f', `title=${title}`, '-f', `body=${bodyOf(body, first)}`, '--jq', '{number: .number, url: .html_url}']
}

/**
 * Open an issue, its body opened with `first`: an agent reports a shortcoming it met where its
 * readers see an agent wrote it (#2862). The issue as GitHub answered. Throws when GitHub cannot
 * answer, or answers no issue.
 */
export async function openIssue(cwd: string, title: string, body: string, first: string, gh: GhRunner): Promise<Issue> {
  const issue = JSON.parse(await gh(issueArgs(title, body, first), cwd)) as Partial<Issue> | null
  if (typeof issue?.number !== 'number' || typeof issue.url !== 'string') throw new Error('GitHub answered no issue')
  return { number: issue.number, url: issue.url }
}
