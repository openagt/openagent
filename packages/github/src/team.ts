import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PROFILES, inTurnFor, ownersOf, ownsIt, profileOf, readTeam, sameLogin, settingsAs, teammateOf, teamPath, whoseIs, type Profile, type Settings, type TeamCaller } from '@openagt/hooks'
import { isRepoOwner } from '@openagt/projects'
import { homedir } from 'node:os'
import { HOST, accountLogins, accountsRoot, changeTeamPicks, isGithubLogin, ownAlone, picksPath, readTeamPicks, type TeamPicks } from './accounts.js'
import { nodeGhRunner, type GhRunner } from './gh.js'
import type { GithubAccount, GithubAccounts } from './cli.js'

// OpenAgent's GitHub accounts on a machine shared by a team (Team mode): each is its adder's (one
// from before, every owner's), its owner shares it with the team or not, and each person's Default
// profile names the one their sessions use. What a person sees, picks and works as is theirs and the shared ones.

/** One account as the team's word says it: whose, and whether shared. */
function owned(team: TeamPicks, login: string): { owner?: string; shared?: boolean } {
  const owner = team.owners[login]
  return { ...(owner !== undefined ? { owner } : {}), ...(team.shared.includes(login) ? { shared: true } : {}) }
}

/** The logins `caller` may work as, in the order their runs take them: theirs, then the shared ones. */
export function loginsFor(caller: TeamCaller, logins: readonly string[], path: string = picksPath()): string[] {
  const team = readTeamPicks(path)
  return inTurnFor(caller, logins, login => owned(team, login))
}

/** The logins of `logins` that are `caller`'s own: the ones they added, not the ones someone else shares with the team. Every one with no caller. */
export function ownLoginsFor(caller: TeamCaller | undefined, logins: readonly string[], path: string = picksPath()): string[] {
  const team = readTeamPicks(path)
  return inTurnFor(caller, logins, login => owned(team, login)).filter(login => ownsIt(caller, owned(team, login)))
}

/**
 * The GitHub account the Default profile names, `caller`'s on a machine shared by a team: the one
 * their sessions work as where nothing else is picked. It may be one this computer no longer has.
 */
export async function defaultLogin(settings: Settings, caller?: TeamCaller): Promise<string | undefined> {
  const saved = await (caller ? settingsAs(settings, caller) : settings).get(PROFILES).catch((): Profile[] => [])
  return profileOf(saved, undefined).options.github?.account
}

/**
 * The login a run of `caller`'s works as: `wanted` (the session's pick, or their Default profile's),
 * when it is theirs or shared, else the first of theirs, else a shared one. Refused when `wanted` is
 * someone else's: a run never goes as an account its person may not use.
 */
export function teamLogin(caller: TeamCaller, wanted: string | undefined, logins: readonly string[], path: string = picksPath()): string | undefined {
  const usable = loginsFor(caller, logins, path)
  if (wanted !== undefined) {
    const found = usable.find(login => sameLogin(login, wanted))
    if (found === undefined) throw new Error(`@${wanted} is not your GitHub account here, and nobody shared it with the team.`)
    return found
  }
  return usable[0]
}

/**
 * The account a run works as that `writer`, a GitHub user who can write to the project, called for
 * on a thread (`/agent`, or `@` and the login of one of OpenAgent's accounts, `named`), whoever's
 * session it is: the caller's. On a machine shared by a team: the account they named when it is a
 * teammate's, theirs or another's (brillout's `@suleimansh-agent` works as suleimansh-agent, and is
 * brillout's session all the same), else the agent account they added in Settings › Accounts, the
 * one their Default profile names (`picked`) when they added several, else none: the project's
 * agent, the account runs use. Someone not on the team has no account of their own here. While Team mode is
 * off, the account they named; none when they named none: the project's agent.
 */
export async function calledAs(writer: string, where: { named?: string; picked?: (caller: TeamCaller) => Promise<string | undefined>; team?: string; root?: string; picks?: string } = {}): Promise<string | undefined> {
  const team = await readTeam(where.team ?? teamPath(process.env))
  if (!team.on) return where.named
  const picks = readTeamPicks(where.picks ?? picksPath())
  const logins = accountLogins(where.root ?? accountsRoot())
  const choose = (among: readonly string[], wanted: string | undefined) => (wanted !== undefined ? among.find(one => sameLogin(one, wanted)) : undefined)
  // A teammate's account answers when named: the caller called it by its name, as they would call that teammate.
  const teammates = logins.filter(login => teammateOf(team, picks.owners[login] ?? team.owner!.login) !== undefined)
  const caller = teammateOf(team, writer)
  if (!caller) return choose(teammates, where.named)
  // Unnamed, theirs alone: an account someone else shares with the team is not the caller's to answer as.
  const own = ownLoginsFor(caller, logins, where.picks ?? picksPath())
  return choose(teammates, where.named) ?? choose(own, await where.picked?.(caller)) ?? own[0]
}

/**
 * The GitHub logins of this OpenAgent's people: on a machine shared by a team, its owners' and its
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

/**
 * Whose agent an account is, by its login: for one of OpenAgent's accounts on a machine shared by a
 * team, whoever added it (one from before Team mode: the owner, while there is one alone); else
 * this computer's person. None for an account that works for more than one person (shared with the
 * team, or every owner's), and for a person's own account, signed in here as them.
 */
export async function agentsOf(where: { team?: string; root?: string; picks?: string; gh?: GhRunner } = {}): Promise<(login: string) => string | undefined> {
  const [team, people] = await Promise.all([readTeam(where.team ?? teamPath(process.env)), peopleLogins(where)])
  const picks = readTeamPicks(where.picks ?? picksPath())
  const owners = ownersOf(team)
  const agents = accountLogins(where.root ?? accountsRoot()).filter(login => !people.some(person => sameLogin(person, login)))
  return login => {
    const agent = agents.find(one => sameLogin(one, login))
    if (agent === undefined) return undefined
    if (!team.on) return people[0]
    if (picks.shared.includes(agent)) return undefined
    return picks.owners[agent] ?? (owners.length === 1 ? owners[0]!.login : undefined)
  }
}

/** The accounts as `caller` sees them: theirs and the shared ones, each saying whose, and "runs" on the one their sessions use where their profile names none. */
export function accountsFor(read: GithubAccounts, caller: TeamCaller | undefined, path: string = picksPath()): GithubAccounts {
  if (!caller) return read
  const team = readTeamPicks(path)
  const logins = read.accounts.map(account => account.login)
  const usable = loginsFor(caller, logins, path)
  const runs = usable[0]
  const accounts = usable.flatMap((login): GithubAccount[] => {
    const account = read.accounts.find(one => one.login === login)
    if (!account) return []
    const own = owned(team, login)
    return [{ ...account, runs: login === runs, of: whoseIs(caller, own), mine: ownsIt(caller, own), ...(own.shared ? { shared: true } : {}) }]
  })
  return { ...read, accounts }
}

/** `login` shared with the team, or not: only its owner does it. */
export function shareAs(caller: TeamCaller, login: string, on: boolean, path: string = picksPath()): void {
  const team = readTeamPicks(path)
  if (!ownsIt(caller, owned(team, login))) throw new Error(`@${login} is someone else’s: only they share it.`)
  changeTeamPicks(now => ({ ...now, teamOwners: caller.owners, shared: on ? [...now.shared.filter(one => one !== login), login] : now.shared.filter(one => one !== login) }), path)
  ownAlone(login, path)
}

/** Whether `caller` may take `login` off: only its owner. */
export function mayForget(caller: TeamCaller | undefined, login: string, path: string = picksPath()): boolean {
  return ownsIt(caller, owned(readTeamPicks(path), login))
}

/** The login about to be started is for `caller`: the account it adds is theirs. */
export function addingFor(caller: TeamCaller | undefined, path: string = picksPath()): void {
  if (!caller) return
  changeTeamPicks(team => ({ ...team, adding: caller.login, teamOwners: caller.owners }), path)
}

/**
 * Where a teammate's own things are kept on a machine shared by a team: beside the machine's
 * person folder, which is the first owner's, never in it. The dashboard's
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

/** Whether `caller` is a teammate with things of their own here: on a machine shared by a team, and not its first owner, whose are the machine's. */
export function isTeammate(caller: TeamCaller | undefined): caller is TeamCaller {
  return caller !== undefined && !caller.first && !caller.guest
}
