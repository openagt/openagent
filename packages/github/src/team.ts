import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ownedFor, ownerOf, ownsIt, readTeam, sameLogin, teammateOf, teamPath, type TeamCaller } from '@openagt/hooks'
import { isRepoOwner } from '@openagt/projects'
import { homedir } from 'node:os'
import { HOST, accountLogins, accountsRoot, changeTeamPicks, isGithubLogin, ownAlone, picksPath, readTeamPicks, type TeamPicks } from './accounts.js'
import { nodeGhRunner, type GhRunner } from './gh.js'
import type { GithubAccount, GithubAccounts } from './cli.js'

// OpenAgent's GitHub accounts on a machine shared by a team (Team mode): each is its adder's (one
// from before, the team owner's), its owner shares it with the team or not, and each person picks
// the one their runs use. What a person sees, picks and works as is theirs and the shared ones.

/** One account as the team's word says it: whose, and whether shared. */
function owned(team: TeamPicks, login: string): { owner?: string; shared?: boolean } {
  const owner = team.owners[login]
  return { ...(owner !== undefined ? { owner } : {}), ...(team.shared.includes(login) ? { shared: true } : {}) }
}

/** The logins `caller` may work as, theirs first, in the folders' order. */
export function loginsFor(caller: TeamCaller, logins: readonly string[], path: string = picksPath()): string[] {
  const team = readTeamPicks(path)
  const theirs = logins.filter(login => ownsIt(caller, owned(team, login)))
  const shared = logins.filter(login => !theirs.includes(login) && ownedFor(caller, owned(team, login)))
  return [...theirs, ...shared]
}

/** The logins of `logins` that are `caller`'s own: the ones they added, not the ones someone else shares with the team. Every one with no caller. */
export function ownLoginsFor(caller: TeamCaller | undefined, logins: readonly string[], path: string = picksPath()): string[] {
  const team = readTeamPicks(path)
  return logins.filter(login => ownsIt(caller, owned(team, login)))
}

/** The account `caller`'s runs use: their pick while they may still use it, else their first, else a shared one; none when there is none. */
export function runsLoginFor(caller: TeamCaller, logins: readonly string[], path: string = picksPath()): string | undefined {
  const usable = loginsFor(caller, logins, path)
  const picked = readTeamPicks(path).runsFor[caller.login.toLowerCase()]
  return (picked !== undefined ? usable.find(login => sameLogin(login, picked)) : undefined) ?? usable[0]
}

/**
 * The login a run of `caller`'s works as: `wanted` (the session's pick, or the one picked for every
 * next run), when it is theirs or shared, else their runs' one. Refused when `wanted` is someone
 * else's: a run never goes as an account its person may not use.
 */
export function teamLogin(caller: TeamCaller, wanted: string | undefined, logins: readonly string[], path: string = picksPath()): string | undefined {
  const usable = loginsFor(caller, logins, path)
  if (wanted !== undefined) {
    const found = usable.find(login => sameLogin(login, wanted))
    if (found === undefined) throw new Error(`@${wanted} is not your GitHub account here, and nobody shared it with the team.`)
    return found
  }
  return runsLoginFor(caller, logins, path)
}

/** What a run someone called for on GitHub works as: an account here, and whose run it is when that account is another teammate's (`for`); or why no run starts. */
export type CalledAs = { ok: true; login: string; for?: string } | { ok: false; why: string }

/**
 * The account a run works as that `writer`, a GitHub user, called for on a thread (`/agent`, or
 * `@` and the login of one of OpenAgent's accounts, `named`). On a machine shared by a team: the
 * account they named when it is a teammate's, theirs or another's (#2671: brillout's
 * `@suleimansh-agent` is a run as suleimansh-agent), else the agent account they added in Settings ›
 * Accounts, the one they picked for their runs when they added several; why no run starts for
 * someone not on the team, or who named none and has no account of their own here. While Team mode
 * is off, the account they named; none when they named none: the run works as the account runs use.
 */
export async function calledAs(writer: string, where: { named?: string; team?: string; root?: string; picks?: string } = {}): Promise<CalledAs | undefined> {
  const team = await readTeam(where.team ?? teamPath(process.env))
  if (!team.on) return where.named !== undefined ? { ok: true, login: where.named } : undefined
  const caller = teammateOf(team, writer)
  if (!caller) return { ok: false, why: `@${writer} is not on the team of this OpenAgent, so it has no GitHub account of theirs to work as: no run was started.` }
  const picks = readTeamPicks(where.picks ?? picksPath())
  const logins = accountLogins(where.root ?? accountsRoot())
  // A teammate's account answers when named: the teammate called it by its name, as they would call that teammate.
  const teammates = logins.filter(login => teammateOf(team, picks.owners[login] ?? team.owner!.login) !== undefined)
  // Unnamed, theirs alone: an account someone else shares with the team is not the caller's to answer as.
  const own = ownLoginsFor(caller, logins, where.picks ?? picksPath())
  const picked = picks.runsFor[caller.login.toLowerCase()]
  const choose = (among: readonly string[], wanted: string | undefined) => (wanted !== undefined ? among.find(one => sameLogin(one, wanted)) : undefined)
  const login = choose(teammates, where.named) ?? choose(own, picked) ?? own[0]
  if (login === undefined) return { ok: false, why: `@${caller.login} has no GitHub account for their agents on this OpenAgent: no run was started. Add one in Settings › Accounts, then write /agent again.` }
  // Another teammate's account works for that teammate: a run of their agent, on what they picked for their runs.
  const owner = picks.owners[login] ?? team.owner!.login
  return { ok: true, login, ...(own.includes(login) ? {} : { for: teammateOf(team, owner)!.login }) }
}

/**
 * The GitHub logins of this OpenAgent's people: on a machine shared by a team, its owner's and its
 * members'; else this computer's person's, as their own `gh` is signed in, read from its config
 * (no call to GitHub). One of OpenAgent's accounts that is among them is a person's own account,
 * signed in here as them: an `@` of it names that person, never calls the agent (#2665).
 */
export async function peopleLogins(where: { team?: string; gh?: GhRunner } = {}): Promise<string[]> {
  const team = await readTeam(where.team ?? teamPath(process.env))
  if (team.on) return [...(team.owner ? [team.owner.login] : []), ...team.members.map(member => member.person?.login ?? member.login)]
  const said = await (where.gh ?? nodeGhRunner())(['config', 'get', '-h', HOST, 'user'], homedir(), { GH_CONFIG_DIR: '' }).catch(() => '')
  const login = said.trim()
  return isGithubLogin(login) ? [login] : []
}

/** The accounts as `caller` sees them: theirs and the shared ones, each saying whose, and "runs" on their own runs' one. */
export function accountsFor(read: GithubAccounts, caller: TeamCaller | undefined, path: string = picksPath()): GithubAccounts {
  if (!caller) return read
  const team = readTeamPicks(path)
  const logins = read.accounts.map(account => account.login)
  const usable = loginsFor(caller, logins, path)
  const runs = runsLoginFor(caller, logins, path)
  const accounts = usable.flatMap((login): GithubAccount[] => {
    const account = read.accounts.find(one => one.login === login)
    if (!account) return []
    const own = owned(team, login)
    return [{ ...account, runs: login === runs, of: ownerOf(caller, own), mine: ownsIt(caller, own), ...(own.shared ? { shared: true } : {}) }]
  })
  return { ...read, accounts }
}

/** `caller`'s runs use `login` from now on: theirs, or a shared one. */
export function useForRunsAs(caller: TeamCaller, login: string, logins: readonly string[], path: string = picksPath()): void {
  if (!loginsFor(caller, logins, path).some(one => sameLogin(one, login))) throw new Error(`@${login} is not your GitHub account here, and nobody shared it with the team.`)
  changeTeamPicks(team => ({ ...team, runsFor: { ...team.runsFor, [caller.login.toLowerCase()]: login } }), path)
}

/** `login` shared with the team, or not: only its owner does it. */
export function shareAs(caller: TeamCaller, login: string, on: boolean, path: string = picksPath()): void {
  const team = readTeamPicks(path)
  if (!ownsIt(caller, owned(team, login))) throw new Error(`@${login} is someone else’s: only they share it.`)
  changeTeamPicks(now => ({ ...now, owner: caller.teamOwner, shared: on ? [...now.shared.filter(one => one !== login), login] : now.shared.filter(one => one !== login) }), path)
  ownAlone(login, path)
}

/** Whether `caller` may take `login` off: only its owner. */
export function mayForget(caller: TeamCaller | undefined, login: string, path: string = picksPath()): boolean {
  return ownsIt(caller, owned(readTeamPicks(path), login))
}

/** The login about to be started is for `caller`: the account it adds is theirs. */
export function addingFor(caller: TeamCaller | undefined, path: string = picksPath()): void {
  if (!caller) return
  changeTeamPicks(team => ({ ...team, adding: caller.login, owner: caller.teamOwner }), path)
}

/**
 * Where a teammate's own things are kept on a machine shared by a team: beside the machine's
 * person folder, which is the owner's, never in it. The dashboard's
 * preferences of theirs are there too (ui's team/preferences.ts).
 */
export function teammateFolder(login: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(env['XDG_CONFIG_HOME'] || env['HOME'] || homedir(), 'openagent-people', login.toLowerCase())
}

/** The users and organizations a teammate named, whose repositories their pickers list: theirs alone, as `github.com/<name>`. */
export async function readTeammateOwners(login: string, env?: NodeJS.ProcessEnv): Promise<string[]> {
  try {
    const { owners } = JSON.parse(await readFile(join(teammateFolder(login, env), 'repo-owners.json'), 'utf8')) as { owners?: unknown }
    return Array.isArray(owners) ? [...new Set(owners.filter(isRepoOwner))] : []
  } catch {
    return []
  }
}

export async function writeTeammateOwners(login: string, owners: readonly string[], env?: NodeJS.ProcessEnv): Promise<void> {
  const dir = teammateFolder(login, env)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'repo-owners.json'), `${JSON.stringify({ owners: [...new Set(owners.filter(isRepoOwner))] }, null, 2)}\n`, { mode: 0o600 })
}

/** Whether `caller` is a teammate: on a machine shared by a team, and not its owner, whose are the machine's. */
export function isTeammate(caller: TeamCaller | undefined): caller is TeamCaller {
  return caller !== undefined && !caller.owner
}
