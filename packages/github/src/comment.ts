import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { GhRunner } from './gh.js'

/**
 * A comment on an issue's or a pull request's thread: how an agent a row woke answers there (#2042). Asked
 * of GitHub's REST API through `gh`, in the repository the working directory is in.
 *
 * It opens with what wrote it: the coding agent's logo, the model and how hard it thought, as the
 * agent's run record says, found through the log path its runner hands the agent (`AGENT_DIARY`).
 * An agent with no run record behind it is said with the 🤖 line. The logos are this package's
 * `assets`, at the version that wrote the comment, as the npm registry serves them through
 * jsDelivr: a comment keeps its pictures however the package changes later.
 */

/**
 * The line every comment this command writes ends with, hidden from readers: what an agent
 * writes here is posted with a person's account, and github-auto-reply must never count it as theirs.
 */
export const COMMENT_MARK = '<!-- openagent -->'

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

/** What wrote a comment or a request: the coding agent by the id a run record names it by, its model and its effort; and who started its run. */
export interface Writer {
  driver?: string | undefined
  model?: string | undefined
  effort?: string | undefined
  started?: StartedBy | undefined
}

/**
 * Where a ticket of the project is opened: the dashboard's secure address, which every computer
 * OpenAgent is installed on answers itself (#1919), so a link to it opens the ticket on whoever's
 * own dashboard follows it.
 */
export const DASHBOARD_URL = 'https://openagent.build'

/** A ticket's page on the dashboard: the project by its address there, its folder's name as its id writes it. */
export function ticketUrl(projectAddress: string, file: string): string {
  return `${DASHBOARD_URL}/${encodeURIComponent(projectAddress)}/tickets/${encodeURIComponent(file)}`
}

/**
 * The first line of a pull request: its {@link bylineOf}, then the tickets it closes, each a link
 * to its page on the dashboard, and whether an automation opened it or a person's session did.
 */
export function requestBylineOf(writer: Writer | undefined, tickets: readonly { file: string; url: string }[]): string {
  const started = writer?.started
  const origin = started === undefined ? undefined : 'automation' in started ? `automation ${started.automation}` : started.login !== undefined ? `@${started.login}'s session` : 'a person\'s session'
  const linked = tickets.map(ticket => `ticket [${ticket.file.replace(/\.md$/, '')}](${ticket.url})`)
  return [bylineOf(writer), ...linked, ...(origin !== undefined ? [origin] : [])].join(' · ')
}

/**
 * The first line, for what `writer` says: the logo, the model (a Claude model without its
 * `claude-` prefix) and the effort, each when it is said; the 🤖 line for no coding agent with a logo.
 */
export function bylineOf(writer: Writer | undefined): string {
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
  return { driver: said('driver'), model: said('model'), effort: said('effort'), started }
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

/** The first line, from the run record beside the log at `diary`. */
export async function byline(diary: string | undefined): Promise<string> {
  return bylineOf(await writerOf(diary))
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
