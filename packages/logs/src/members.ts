import type { HostPerson } from '@openagt/git/plugin'
import { noreplyEmail, sameLogin, teammateOf, type Team } from '@openagt/team'
import { sessionsOf, type SessionsDeps } from './sessions.js'

// The people of the team this computer is shared by (Team mode), each with the sessions they started
// lately: what the Overview's Members card lists.

/** A person of the team, and their sessions of the days asked for. */
export interface Member {
  /** Their GitHub username. */
  login: string
  name?: string
  /** Their picture on GitHub: an https address. */
  avatar?: string
  /** They are the one asking. */
  you?: true
  /** How many sessions they started. */
  sessions: number
  /** Of those, how many work now. */
  working: number
  /** Of those, how many wait on an answer to go on. */
  waiting: number
  /** What those sessions cost, in US dollars. */
  cost: number
  /** When they started the last of them, ISO. */
  lastAt?: string
}

export interface MembersDeps extends SessionsDeps {
  team: () => Promise<Team>
  /** The people behind the emails sessions are kept under, as the git host of the project at `dir` knows them. */
  people: (dir: string, emails: readonly string[]) => Promise<HostPerson[]>
}

/**
 * Everyone on the team, its owners and its members, with the sessions they started since `since` (ms)
 * in the projects `projectIds`: whoever has one working first, then the most sessions. Someone added
 * who never signed in is left out while they have no such session. None while Team mode is off. A
 * session the scheduler started, nobody asking, is nobody's.
 */
export async function teamMembers(projectIds: readonly string[], since: number, deps: MembersDeps, asking?: string): Promise<Member[] | null> {
  const team = await deps.team()
  if (!team.on || !team.owner) return null
  // The first owner, then everyone let in, the other owners among them.
  const people = [team.owner, ...team.members].flatMap(({ login }) => teammateOf(team, login) ?? [])
  // Someone who never signed in may have sessions all the same: the ones they called an agent for on their git host.
  const neverSignedIn = new Set(team.members.filter(({ person }) => person === undefined).map(({ login }) => login))
  const sessions = (await sessionsOf(projectIds, deps)).filter(({ session }) => session.person !== undefined && session.scheduled === undefined && Date.parse(session.startedAt) >= since)

  // A teammate's sessions are kept under GitHub's address for them; the first owner's from before
  // Team mode under their own email, whose account their projects' git host knows.
  const loginOf = new Map(people.flatMap(({ login, id }) => [noreplyEmail({ login }), noreplyEmail({ login, ...(id !== undefined ? { id } : {}) })].map(email => [email.toLowerCase(), login] as const)))
  const unknown = new Map<string, Set<string>>()
  for (const { project, session } of sessions) {
    if (project && !loginOf.has(session.person!.toLowerCase())) unknown.set(project.dir, (unknown.get(project.dir) ?? new Set()).add(session.person!))
  }
  const known = await Promise.all([...unknown].map(([dir, emails]) => deps.people(dir, [...emails]).catch((): HostPerson[] => [])))
  for (const { email, login } of known.flat()) loginOf.set(email.toLowerCase(), login)

  return people
    .map(({ login, name, avatar }): Member => {
      const theirs = sessions.map(({ session }) => session).filter(({ person }) => sameLogin(loginOf.get(person!.toLowerCase()) ?? '', login))
      const lastAt = theirs.map(({ startedAt }) => startedAt).sort().at(-1)
      return {
        login,
        ...(name !== undefined ? { name } : {}),
        ...(avatar !== undefined ? { avatar } : {}),
        ...(asking !== undefined && sameLogin(asking, login) ? { you: true as const } : {}),
        sessions: theirs.length,
        working: theirs.filter(({ status }) => status === 'working').length,
        waiting: theirs.filter(({ status }) => status === 'waiting').length,
        cost: Math.round(theirs.reduce((sum, { cost = 0 }) => sum + cost, 0) * 100) / 100,
        ...(lastAt !== undefined ? { lastAt } : {}),
      }
    })
    .filter(({ login, sessions }) => sessions > 0 || !neverSignedIn.has(login))
    .sort((a, b) => Number(b.working > 0) - Number(a.working > 0) || b.sessions - a.sessions || (b.lastAt ?? '').localeCompare(a.lastAt ?? ''))
}
