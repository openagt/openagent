import { requestsOfSessions, requestsReadBy, sessionsOf } from '@openagt/sessions'
import { readTeam, teamPath } from '@openagt/team'
import { read, type RpcHost } from '@openagt/ui/rpc'
import { gitAccountsOf, type HostPerson } from '@openagt/git/plugin'
import { teamMembers, type Member } from './members.js'
import { findSessions, readSessions, type FoundSession, type SessionsAsked, type SessionsDeps, type SessionsRead } from './sessions.js'

// The logs' server part (`@openagt/ui/rpc`): the sessions their lists show and the search finds
// (`sessions.ts`), and the team their Overview card lists (`members.ts`). What a caller sends is
// checked here, whatever its type says: it comes from a page.

const DAY = 86_400_000

/** A count a page asks for: a whole number above 0. */
function count(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(`${name} is a whole number above 0`)
  return value
}

/** The ids a page sent, of sessions or of projects, or the emails of people. */
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter(id => typeof id === 'string') : [])

const depsOf = (host: RpcHost): SessionsDeps => ({ projects: host.projects, sessions: sessionsOf(host.plugins).list, requests: listed => requestsOfSessions(listed, requestsReadBy(host.plugins)) })

/** The sessions a list shows: of the project the call is in, or everywhere. */
export const sessions = read(async (host: RpcHost, { everywhere, limit, kept }: SessionsAsked): Promise<SessionsRead> => {
  return readSessions({ everywhere: everywhere === true, limit: count('limit', limit), kept: idsOf(kept) }, everywhere === true ? undefined : await host.project(), depsOf(host))
})

/** Every session of these projects, for the search. */
export const found = read(async (host: RpcHost, { projects }: { projects: string[] }): Promise<FoundSession[]> => findSessions(idsOf(projects), depsOf(host)))

/**
 * The accounts behind these commit emails at the git host of `project`, each with its login and picture: an
 * email the host knows nobody for is left out. The project is named, not the one the call is in: a list
 * of every project's sessions has those of a project where the plugin is off too.
 */
export const people = read(async (host: RpcHost, { project, emails }: { project: string; emails: string[] }): Promise<HostPerson[]> => {
  const of = (await host.projects()).find(({ id }) => id === project)
  return of ? gitAccountsOf(host.plugins).people(of.dir, idsOf(emails)) : []
})

/** Everyone on the team, each with their sessions of the last `days` days, or with none said of all time, in these projects; none while Team mode is off. */
export const members = read(
  async (host: RpcHost, { projects, days }: { projects: string[]; days?: number }): Promise<Member[] | null> =>
    teamMembers(idsOf(projects), days === undefined ? 0 : Date.now() - count('days', days) * DAY, { ...depsOf(host), team: () => readTeam(teamPath(process.env)), people: gitAccountsOf(host.plugins).people }, host.caller?.login),
)
