import type { TeamCaller } from './team.js'

// Who did something to a session: on a machine shared by a team, each thing done to a
// session from outside its agent (a message, a Stop, an answer, a press) is kept in its log with
// who did it, and so is what OpenAgent did of itself. A run's record said only who started it.

/** A person, as a session's log names who did something to it. */
export interface Person {
  /** Their GitHub username. */
  login: string
  name?: string
  /** Their picture on GitHub: an https address. */
  avatar?: string
}

/**
 * Why OpenAgent did something to a session of itself: `update`, it stopped the session to update
 * itself, from the commit `from` that ran to the commit `to` it built, when it knew them; `restart`,
 * to start again with no update, and went on with it once back; `scheduler`, a row of its scheduler
 * (`row`, by its name) started or went on with it, for what `for` wrote on the git host (their
 * username), when that was one person.
 */
export type OpenAgentDid = ({ openagent: 'update' } & UpdatedCommits) | { openagent: 'restart' } | { openagent: 'scheduler'; row?: string; for?: string }

/** The commits an update of OpenAgent went from and to, when it knew them. */
export interface UpdatedCommits {
  from?: string
  to?: string
}

/** A commit as a line of a file names it: a full or short hash. */
const COMMIT = /^[0-9a-f]{7,64}$/

/** The commits of an update as a line of a file keeps them, as far as they are commits. */
export function updatedCommitsOf(value: unknown): UpdatedCommits {
  if (typeof value !== 'object' || value === null) return {}
  const v = value as Record<string, unknown>
  return {
    ...(typeof v['from'] === 'string' && COMMIT.test(v['from']) ? { from: v['from'] } : {}),
    ...(typeof v['to'] === 'string' && COMMIT.test(v['to']) ? { to: v['to'] } : {}),
  }
}

/** Who did something to a session: a person signed in, or OpenAgent itself. */
export type By = Person | OpenAgentDid

/** A team caller as a session's log names them. */
export function personOf(caller: TeamCaller): Person {
  return { login: caller.login, ...(caller.name !== undefined ? { name: caller.name } : {}), ...(caller.avatar !== undefined ? { avatar: caller.avatar } : {}) }
}

/** Whether `by` is OpenAgent itself, not a person. */
export function isOpenAgent(by: By): by is OpenAgentDid {
  return 'openagent' in by
}

/** A GitHub username as GitHub allows one. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

/** `by` as a line of a file keeps it, as far as it is one: a log is a file anyone with the project can write. */
export function byOf(value: unknown): By | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (v['openagent'] === 'update') return { openagent: 'update', ...updatedCommitsOf(v) }
  if (v['openagent'] === 'restart') return { openagent: 'restart' }
  if (v['openagent'] === 'scheduler') {
    return {
      openagent: 'scheduler',
      ...(typeof v['row'] === 'string' && v['row'] !== '' ? { row: v['row'] } : {}),
      ...(typeof v['for'] === 'string' && LOGIN.test(v['for']) ? { for: v['for'] } : {}),
    }
  }
  if (typeof v['login'] !== 'string' || !LOGIN.test(v['login'])) return undefined
  return {
    login: v['login'],
    ...(typeof v['name'] === 'string' && v['name'].trim() !== '' ? { name: v['name'] } : {}),
    ...(typeof v['avatar'] === 'string' && v['avatar'].startsWith('https://') ? { avatar: v['avatar'] } : {}),
  }
}

/** `{ by }` for an object that says who, nothing for none: what a line or an event is spread with. */
export function byField(by: By | undefined): { by?: By } {
  return by !== undefined ? { by } : {}
}

/** Whether two say the same person, or the same of OpenAgent's: who is who by their username, as GitHub says. */
export function sameBy(a: By | undefined, b: By | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (isOpenAgent(a) || isOpenAgent(b)) return isOpenAgent(a) && isOpenAgent(b) && a.openagent === b.openagent
  return a.login.toLowerCase() === b.login.toLowerCase()
}

/**
 * A person as the agent is told of them: their name with their username, or the username alone.
 * What OpenAgent did is said by why.
 */
export function byWords(by: By): string {
  if (!isOpenAgent(by)) return by.name !== undefined ? `${by.name} (@${by.login})` : `@${by.login}`
  if (by.openagent === 'scheduler') return `OpenAgent's scheduler${by.row !== undefined ? ` (its row ${by.row})` : ''}${by.for !== undefined ? `, for @${by.for}'s comment` : ''}`
  return by.openagent === 'update' ? 'OpenAgent, to update itself' : 'OpenAgent, to start again'
}
