import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sameLogin, type TeamCaller } from './team.js'

// Team mode's file (a computer shared by a team, each person signed in as themselves with GitHub):
// what it keeps, in one file of the computer's own beside the registry, mode 0600. Whether it is
// on, whose it is, who may sign in, and the browsers signed in, each by a hash of its key, never
// the key. The dashboard (`ui`'s team/) keeps it; a module reads it to know who is on the team,
// say who wrote on GitHub. Off, as on every laptop, nobody signs in.

/** A person as GitHub says who they are. */
export interface TeamPerson {
  login: string
  /** GitHub's number for the account: the same after a rename. */
  id: number
  name?: string
  avatar?: string
}

/** One person an owner let in, by GitHub username; who they are once they have signed in. */
export interface TeamMember {
  login: string
  /** When an owner added them (ISO). */
  added: string
  /** They are an owner too: they change how the computer is kept, as the first owner does. */
  owner?: true
  /** GitHub's account, from their first sign-in. */
  person?: TeamPerson
  /** Their last sign-in (ISO). */
  signedIn?: string
}

/** A browser signed in: whose it is, by GitHub username, and until when. */
export interface TeamSession {
  /** sha256 of the cookie's key, hex. */
  hash: string
  login: string
  expires: string
}

/** What the file holds. */
export interface Team {
  on: boolean
  /** The first owner, who turned it on: the one who turns it off, and nobody removes. */
  owner?: TeamPerson
  members: TeamMember[]
  sessions: TeamSession[]
  /**
   * A key the programs on this computer call the dashboard with (a second `openagent`): it is
   * behind a proxy that every visitor reaches from this computer's own address, so a call from here
   * says nothing of who made it. Whoever reads this file is this computer's person, as the first owner.
   */
  localKey?: string
}

export const TEAM_FILE = 'openagent-team.json'

/** The team file: `$XDG_CONFIG_HOME/openagent-team.json`, else `~/.openagent-team.json`, as the registry. */
export function teamPath(env: NodeJS.ProcessEnv): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, TEAM_FILE)
  return join(env.HOME ?? '', '.' + TEAM_FILE)
}

const OFF: Team = { on: false, members: [], sessions: [] }

/** The file read as it is: off when it is absent or unreadable. */
export async function readTeam(path: string): Promise<Team> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return OFF
  }
  try {
    return teamOf(JSON.parse(text) as unknown)
  } catch {
    return OFF
  }
}

/** What a parsed file says, whatever is wrong in it dropped. */
function teamOf(raw: unknown): Team {
  if (typeof raw !== 'object' || raw === null) return OFF
  const r = raw as Record<string, unknown>
  const owner = personOf(r.owner)
  const members = Array.isArray(r.members)
    ? r.members.flatMap((m: unknown): TeamMember[] => {
        if (typeof m !== 'object' || m === null) return []
        const o = m as Record<string, unknown>
        if (typeof o.login !== 'string' || typeof o.added !== 'string') return []
        const person = personOf(o.person)
        return [{ login: o.login, added: o.added, ...(o.owner === true ? { owner: true as const } : {}), ...(person ? { person } : {}), ...(typeof o.signedIn === 'string' ? { signedIn: o.signedIn } : {}) }]
      })
    : []
  const sessions = Array.isArray(r.sessions)
    ? r.sessions.flatMap((s: unknown): TeamSession[] => {
        if (typeof s !== 'object' || s === null) return []
        const o = s as Record<string, unknown>
        return typeof o.hash === 'string' && typeof o.login === 'string' && typeof o.expires === 'string' ? [{ hash: o.hash, login: o.login, expires: o.expires }] : []
      })
    : []
  // On with nobody to own it is no team anyone could change: off.
  return {
    on: r.on === true && owner !== undefined,
    ...(owner ? { owner } : {}),
    members,
    sessions,
    ...(typeof r.localKey === 'string' ? { localKey: r.localKey } : {}),
  }
}

function personOf(raw: unknown): TeamPerson | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const o = raw as Record<string, unknown>
  if (typeof o.login !== 'string' || typeof o.id !== 'number') return undefined
  return { login: o.login, id: o.id, ...(typeof o.name === 'string' ? { name: o.name } : {}), ...(typeof o.avatar === 'string' ? { avatar: o.avatar } : {}) }
}

/** Every owner, the first owner first; one who has not signed in yet, by their username alone. None while nobody turned it on. */
export function ownersOf(team: Team): TeamPerson[] {
  if (!team.owner) return []
  return [team.owner, ...team.members.filter(member => member.owner).map(member => member.person ?? { login: member.login, id: 0 })]
}

/** Whether `login` may sign in: an owner or a member. */
export function mayEnter(team: Team, login: string): boolean {
  return (team.owner !== undefined && sameLogin(team.owner.login, login)) || team.members.some(m => sameLogin(m.login, login))
}

/**
 * The teammate `login` is, as a call or a session is for them: an owner or a member, on a computer whose
 * Team mode is on; none for anyone else, and for every login while Team mode is off.
 */
export function teammateOf(team: Team, login: string): TeamCaller | undefined {
  if (!team.on || !team.owner || !mayEnter(team, login)) return undefined
  const first = sameLogin(team.owner.login, login)
  const member = first ? undefined : team.members.find(m => sameLogin(m.login, login))
  const person = first ? team.owner : member?.person
  return {
    login: person?.login ?? login,
    ...(person?.name ? { name: person.name } : {}),
    ...(person?.id ? { id: person.id } : {}),
    ...(person?.avatar ? { avatar: person.avatar } : {}),
    owner: first || member?.owner === true,
    ...(first ? { first: true as const } : {}),
    owners: ownersOf(team).map(owner => owner.login),
  }
}

/**
 * The person a session was started for, with their role as the team has it now: what a session that
 * goes on reads, whatever its record said as it started. Made an owner since, they are one; a member
 * again, or off the team, they are none. Who they are stays as recorded, and so does the whole of it
 * for a guest, who has no role, and while Team mode is off.
 */
export function withRoleNow(team: Team, caller: TeamCaller): TeamCaller {
  if (!team.on || caller.guest) return caller
  const now = teammateOf(team, caller.login)
  const { first: _was, ...person } = caller
  return { ...person, owner: now?.owner === true, ...(now?.first ? { first: true as const } : {}), owners: ownersOf(team).map(owner => owner.login) }
}
