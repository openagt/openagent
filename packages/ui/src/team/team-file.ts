import { createHash, randomBytes } from 'node:crypto'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { mayEnter, readTeam, sameLogin, type Team, type TeamPerson } from '@openagt/team'

// Team mode's file (`@openagt/team`'s team-file.ts) as the dashboard keeps it: read again when it changed,
// changed one change at a time, and the browsers signed in. Off, as on every laptop, nobody signs
// in and the dashboard is the person's who runs it.

const TEAM_FILE_MODE = 0o600
/** How long a browser stays signed in. */
export const SESSION_DAYS = 30

/**
 * The team file of one computer: read again only when it changed on disk (a `openagent team` typed
 * on the computer changes it under the dashboard), and changed one change at a time.
 */
export interface TeamStore {
  read(): Promise<Team>
  /** Change it: `change` gets what is there now and gives back what is saved. */
  change(change: (team: Team) => Team): Promise<Team>
}

export function teamStore(path: string): TeamStore {
  let cached: { mtimeMs: number; team: Team } | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const read = async (): Promise<Team> => {
    const mtimeMs = await stat(path).then(
      s => s.mtimeMs,
      () => -1,
    )
    if (cached?.mtimeMs === mtimeMs) return cached.team
    const team = await readTeam(path)
    cached = { mtimeMs, team }
    return team
  }
  const change = (fn: (team: Team) => Team): Promise<Team> => {
    const next = queue.then(async () => {
      const team = fn(await readTeam(path))
      await mkdir(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      await writeFile(temp, `${JSON.stringify(team, null, 2)}\n`, { mode: TEAM_FILE_MODE })
      await rename(temp, path)
      cached = undefined
      return team
    })
    queue = next.catch(() => undefined)
    return next
  }
  return { read, change }
}

/** A new key: 32 random bytes, url-safe. */
export function newKey(): string {
  return randomBytes(32).toString('base64url')
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** The person signed in with `key`, while the session holds and they may still enter. */
export function personOfKey(team: Team, key: string, now = new Date()): TeamPerson | undefined {
  const hash = hashKey(key)
  const session = team.sessions.find(s => s.hash === hash && Date.parse(s.expires) > now.getTime())
  return session && personOfLogin(team, session.login)
}

/** The person of the team by their GitHub username, while they may enter: the first owner, or one an owner added. */
function personOfLogin(team: Team, login: string): TeamPerson | undefined {
  if (!mayEnter(team, login)) return undefined
  if (team.owner && sameLogin(team.owner.login, login)) return team.owner
  const member = team.members.find(m => sameLogin(m.login, login))
  return member?.person ?? (member ? { login: member.login, id: 0 } : undefined)
}

/** Everyone with a browser signed in now, the first owner first, who is always among them: a program of this computer's calls as them. */
export function peopleSignedIn(team: Team, now = new Date()): TeamPerson[] {
  const people = new Map<string, TeamPerson>()
  for (const login of [team.owner?.login, ...team.sessions.filter(s => Date.parse(s.expires) > now.getTime()).map(s => s.login)]) {
    const person = login !== undefined && !people.has(login.toLowerCase()) ? personOfLogin(team, login) : undefined
    if (person) people.set(person.login.toLowerCase(), person)
  }
  return [...people.values()]
}

/** `team` with a new browser signed in as `person`, and their member row told so; ended sessions dropped. */
export function signedIn(team: Team, person: TeamPerson, hash: string, now = new Date()): Team {
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const first = team.owner !== undefined && sameLogin(team.owner.login, person.login)
  return {
    ...team,
    ...(first ? { owner: person } : {}),
    members: team.members.map(m => (sameLogin(m.login, person.login) ? { ...m, login: person.login, person, signedIn: now.toISOString() } : m)),
    sessions: [...team.sessions.filter(s => Date.parse(s.expires) > now.getTime()), { hash, login: person.login, expires }],
  }
}
