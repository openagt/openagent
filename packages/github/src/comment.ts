import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { GhRunner } from './gh.js'

/**
 * A comment on an issue's or a pull request's thread: how an agent a row woke answers there (#2042). Asked
 * of GitHub's REST API through `gh`, in the repository the working directory is in.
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

/**
 * The tickets a comment names with its lines `Ticket: tickets/<file>`, which its first line links
 * to their pages, as a pull request's links the tickets it closes: an agent that answered a new
 * issue with a ticket made names it so (#2588). A comment closes none, so its `Closes` lines link nothing.
 */
export function ticketsOfComment(body: string): Set<string> {
  const named = new Set<string>()
  for (const [, file] of body.matchAll(/^\s*Ticket:\s+tickets\/(\S+?\.md)\s*$/gim)) named.add(file!)
  return named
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
 * (`work-queue`), or a person, in a session of theirs, by their GitHub username on a machine
 * shared by a team.
 */
export type StartedBy = { automation: string } | { person: true; login?: string }

/** What wrote a comment or a request: the coding agent by the id a run record names it by, its model and its effort; its run, by its id, and who started it. */
export interface Writer {
  driver?: string | undefined
  model?: string | undefined
  effort?: string | undefined
  run?: string | undefined
  started?: StartedBy | undefined
}

/** Where a project's pages are on the dashboard at `base` (`https://experiment.tail928322.ts.net`): the project by its address there, its folder's name as its id writes it. */
export function projectUrl(base: string, projectAddress: string): string {
  return `${base}/${encodeURIComponent(projectAddress)}`
}

/** What a first line links to on the dashboard: each ticket a pull request closes, by its file, and the session that wrote it. */
export interface Links {
  tickets?: readonly { file: string; url: string }[] | undefined
  session?: string | undefined
}

/**
 * The first line of a comment or a pull request, for what `writer` says: the logo, the model (a
 * Claude model without its `claude-` prefix) and the effort, each when it is said; the 🤖 line for
 * no coding agent with a logo. With `links`, then each ticket it closes, a link to its page on the
 * dashboard, and who started the run that wrote it, a link to its session there when it is known:
 * "Agent session" for an automation's, "@login's session", "a person's session", or "session" when who started it is not.
 */
export function bylineOf(writer: Writer | undefined, links: Links = {}): string {
  const started = writer?.started
  const origin = started === undefined ? undefined : 'automation' in started ? 'Agent session' : started.login !== undefined ? `@${started.login}'s session` : 'a person\'s session'
  const linked = (links.tickets ?? []).map(ticket => `ticket [${ticket.file.replace(/\.md$/, '')}](${ticket.url})`)
  const said = links.session !== undefined ? `[${origin ?? 'session'}](${links.session})` : origin
  return [agentOf(writer), ...linked, ...(said !== undefined ? [said] : [])].join(' · ')
}

/** The coding agent's logo, its model and its effort, each when it is said; the 🤖 line for no coding agent with a logo. */
function agentOf(writer: Writer | undefined): string {
  const logo = writer?.driver !== undefined ? LOGOS[writer.driver] : undefined
  if (logo === undefined) return AUTOMATED
  const model = writer!.model?.replace(/^claude-/, '')
  const effort = writer!.effort !== undefined ? `${writer!.effort} effort` : undefined
  const on = [model, effort].filter(part => part !== undefined).join(' · ')
  return on === '' ? logo : `${logo} ${on}`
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
 * the scheduler, else a person; read up to that line alone, a long log is not read whole.
 */
export async function startedIn(diary: string): Promise<StartedBy | undefined> {
  const lines = createInterface({ input: createReadStream(diary), crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (!line.includes('"kind":"start"')) continue
      const entry = JSON.parse(line) as { kind?: unknown; by?: Record<string, unknown> }
      if (entry.kind !== 'start') continue
      const by = entry.by
      if (by?.['openagent'] === 'scheduler') return typeof by['row'] === 'string' ? { automation: by['row'] } : undefined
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

/**
 * The gh command line of a new comment on issue or pull request `number`: the first line, the text,
 * the mark. With `replyTo`, a line comment of pull request `number` by its id, a reply in that line
 * comment's thread, where its reviewer reads it, instead of one in the conversation.
 */
export function commentArgs(number: number, body: string, first: string, replyTo?: number): string[] {
  const where = replyTo !== undefined ? `pulls/${number}/comments/${replyTo}/replies` : `issues/${number}/comments`
  return ['api', `repos/{owner}/{repo}/${where}`, '-f', `body=${first}\n\n${body}\n\n${COMMENT_MARK}`, '--jq', '{id: .id, url: .html_url}']
}

/**
 * A line comment, by its id or its address as GitHub shows it (`…/pull/7#discussion_r123`, which
 * a woken agent is told): its id; none for anything else.
 */
export function lineCommentId(said: string): number | undefined {
  const id = /^(?:\d+|https:\/\/github\.com\/[^#\s]+\/pull\/\d+(?:\/files)?#(?:discussion_)?r(\d+))$/.exec(said.trim())
  const number = id === null ? NaN : Number(id[1] ?? said.trim())
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

/** Post a comment on issue or pull request `number`, opened with `first`, or a reply to its line comment `replyTo`: the comment as GitHub answered. Throws when GitHub cannot answer, or answers no comment. */
export async function writeComment(cwd: string, number: number, body: string, first: string, gh: GhRunner, replyTo?: number): Promise<Comment> {
  const answer = JSON.parse(await gh(commentArgs(number, body, first, replyTo), cwd)) as Partial<Comment> | null
  if (typeof answer?.id !== 'number' || typeof answer.url !== 'string') throw new Error('GitHub answered no comment')
  return { id: answer.id, url: answer.url }
}
