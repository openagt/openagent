// Team mode (`ui`'s team/): one computer shared by a team, each person signed in with GitHub, as
// themselves. A module learns who it acts for from the caller its function is handed
// (`RpcComputerHost.caller`), and a session from the one it was started for (`SessionOptions.caller`, kept
// on its record): none on a computer of one person, where everything is that person's.

/** Who a call or a session is for, on a computer shared by a team. */
export interface TeamCaller {
  /** Their GitHub username. */
  login: string
  name?: string
  /** GitHub's number for them: their commits' address (`<id>+<login>@users.noreply.github.com`). */
  id?: number
  /** Their picture on GitHub, as of their last sign-in: an https address. */
  avatar?: string
  /** Whether they are an owner: one who changes how the computer is kept, and whose its own accounts are. */
  owner: boolean
  /**
   * The first owner, who turned Team mode on: the computer's own preferences and picks, from before
   * Team mode, are theirs. Every other owner has their own, as a member does.
   */
  first?: true
  /** Every owner's GitHub username, the first owner's first: whose what has no owner is. */
  owners: string[]
  /**
   * Not one of this OpenAgent's people: someone who can write to the project on its git host and
   * called its agent there, whose session it is. They have nothing of their own here, and their session goes
   * on this computer's accounts and picks, as a session of the computer's own.
   */
  guest?: true
}

/** A team caller as a session's log names them. */
export function personOf(caller: TeamCaller): Pick<TeamCaller, 'login' | 'name' | 'avatar'> {
  return { login: caller.login, ...(caller.name !== undefined ? { name: caller.name } : {}), ...(caller.avatar !== undefined ? { avatar: caller.avatar } : {}) }
}

/** Logins compare as GitHub compares them: case does not count. */
export function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/**
 * Whether a login on a git host is an agent's: it ends in `-agent`. What Safe asks of OpenAgent's accounts, so a
 * person's own login is never taken for their agent's, and what tells an agent's 👀 from a person's on GitHub.
 */
export function isAgentLogin(login: string): boolean {
  return /.-agent$/i.test(login)
}

/**
 * Whether something owned (`owner`, a GitHub username; none: from before Team mode, every
 * owner's) and maybe shared is for `caller`: theirs, or shared. Everything is, with no caller.
 */
export function ownedFor(caller: TeamCaller | undefined, owned: { owner?: string; shared?: boolean }): boolean {
  if (!caller || caller.guest) return true
  if (owned.shared) return true
  return owned.owner === undefined ? caller.owner : sameLogin(owned.owner, caller.login)
}

/** Whether `caller` may change something owned: only its owner (every owner of the team for what has none); anyone with no caller, and a guest's session, which goes on this computer's. */
export function ownsIt(caller: TeamCaller | undefined, owned: { owner?: string }): boolean {
  if (!caller || caller.guest) return true
  return owned.owner === undefined ? caller.owner : sameLogin(owned.owner, caller.login)
}

/** Whether `caller` may take something owned off this computer: whoever may change it ({@link ownsIt}), and every owner of the team, also a teammate's that is not shared (#3467). */
export function mayRemove(caller: TeamCaller | undefined, owned: { owner?: string }): boolean {
  return ownsIt(caller, owned) || caller?.owner === true
}

/**
 * What of `items` is for `caller` ({@link ownedFor}), in the order their sessions take them: theirs,
 * then the shared ones, each in the order given. What has no owner is among the first owner's, from
 * before Team mode; to another owner it comes after what they added themselves, so a teammate made
 * an owner goes on running on their own.
 */
export function inTurnFor<T>(caller: TeamCaller | undefined, items: readonly T[], ownedOf: (item: T) => { owner?: string; shared?: boolean }): T[] {
  if (!caller || caller.guest) return [...items]
  const turn = (item: T): number => {
    const owned = ownedOf(item)
    if (!ownsIt(caller, owned)) return 2
    return owned.owner === undefined && !caller.first ? 1 : 0
  }
  return items.filter(item => ownedFor(caller, ownedOf(item))).sort((a, b) => turn(a) - turn(b))
}

/** Where a command a module's page runs finds who it runs for (`callerFromEnv`): JSON of a {@link TeamCaller}. */
export const CALLER_ENV = 'OPENAGENT_CALLER'

/** The caller a command was run for, from its environment; none on a computer of one person. */
export function callerFromEnv(env: NodeJS.ProcessEnv = process.env): TeamCaller | undefined {
  const raw = env[CALLER_ENV]
  if (!raw) return undefined
  try {
    return teamCallerOf(JSON.parse(raw))
  } catch {
    return undefined
  }
}

/** A caller as a record or a file keeps one, as far as it is one. */
export function teamCallerOf(value: unknown): TeamCaller | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const parsed = value as Partial<TeamCaller>
  if (typeof parsed.login !== 'string' || typeof parsed.owner !== 'boolean') return undefined
  return {
    login: parsed.login,
    owner: parsed.owner,
    ...(parsed.first === true ? { first: true as const } : {}),
    owners: Array.isArray(parsed.owners) ? parsed.owners.filter(login => typeof login === 'string') : [],
    ...(typeof parsed.name === 'string' ? { name: parsed.name } : {}),
    ...(typeof parsed.id === 'number' ? { id: parsed.id } : {}),
    ...(typeof parsed.avatar === 'string' && parsed.avatar.startsWith('https://') ? { avatar: parsed.avatar } : {}),
    ...(parsed.guest === true ? { guest: true as const } : {}),
  }
}

/** `login`, someone who is none of this OpenAgent's people, as the caller of a session their words on the git host started: a guest of the team of `owners`, none while Team mode is off. */
export function guestOf(login: string, owners: string[]): TeamCaller {
  return { login, owner: false, owners, guest: true }
}

/** The environment that says `caller` to a command: none for no caller. */
export function callerEnv(caller: TeamCaller | undefined): Record<string, string> {
  return caller ? { [CALLER_ENV]: JSON.stringify(caller) } : {}
}

/** Whose something owned is, in words: "@brillout's", or for what has no owner "the owners'" (the one owner's name, when there is one). */
export function whoseIs(caller: TeamCaller, owned: { owner?: string }): string {
  const one = owned.owner ?? (caller.owners.length === 1 ? caller.owners[0] : undefined)
  return one !== undefined ? `@${one}'s` : "the owners'"
}

/** The owners by name, for a sentence saying only they do something: "@suleimansh", "@suleimansh or @brillout", "@a, @b or @c". */
export function anyOwner(owners: readonly string[]): string {
  const names = owners.map(login => `@${login}`)
  const last = names.pop()
  if (last === undefined) return 'an owner'
  return names.length > 0 ? `${names.join(', ')} or ${last}` : last
}

/** GitHub's own address for a person: what their sessions are kept under, on a computer shared by a team. */
export function noreplyEmail(caller: Pick<TeamCaller, 'login' | 'id'>): string {
  return caller.id !== undefined ? `${caller.id}+${caller.login}@users.noreply.github.com` : `${caller.login}@users.noreply.github.com`
}

/**
 * Who this process acts for now. In a session's own process and a module's command, the one its
 * environment says ({@link CALLER_ENV}); the dashboard, which acts for each request's caller in
 * turn, tells it where to ask ({@link readCallersWith}). What a setting kept per person reads.
 */
let callerNowIs: () => TeamCaller | undefined = () => callerFromEnv(process.env)

export function callerNow(): TeamCaller | undefined {
  return callerNowIs()
}

/** Ask `read` who this process acts for now: the dashboard's request at work. */
export function readCallersWith(read: () => TeamCaller | undefined): void {
  callerNowIs = read
}
