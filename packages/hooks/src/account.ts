import type { MergeLookup } from './rpc.js'

/** What git work outside a run takes to reach a remote as an account: cloning a project, listing a remote's branches. */
export interface GitAccess {
  /** Variables for git's environment: its credential settings, and who commits. */
  env: Record<string, string>
}

/** A person, as a git host's sign-in says them. */
export interface SignedInPerson {
  login: string
  id: number
  name?: string
  avatar?: string
}

/**
 * Signing a person in at a git host with the login that is also an account of theirs: on a machine
 * shared by a team, one sign-in says who they are and brings their repositories. Each sign-in under
 * way has an id, and ends kept, as the person's account, or dropped, nothing of it left here.
 */
export interface AccountSignIn {
  /** Whether a person can sign in this way on this computer now. */
  here(): Promise<boolean>
  /** Start one: the code the person types at the host's page, and the seconds it holds. None when one cannot be started now. */
  start(): Promise<{ id: string; userCode: string; verificationUri: string; expiresIn: number } | undefined>
  /** How one goes: still waiting, over with why, or the person the host says. */
  poll(id: string): Promise<{ state: 'pending' } | { state: 'ended'; reason: string } | { state: 'done'; person: SignedInPerson }>
  /** The login becomes the account of the person it is of, theirs alone. An account kept before with nobody's name on it is `teamOwner`'s. */
  keep(id: string, teamOwner: string): Promise<void>
  /** Nothing of it stays here. */
  drop(id: string): Promise<void>
}

/** A module's accounts, used outside a run; inside one, the module's step at `RunOrder.ACCOUNTS`, the run's first, sets them in the run's environment. */
export interface AccountAccess {
  /** How to reach `remote`, an https address, as the account this computer picked; none when no account of the module's is for it. */
  git?(remote: string): Promise<GitAccess | undefined>
  /** OpenAgent's accounts at each git host the module answers for, none there too: what tells a host a module answers for. */
  hosts?(): Promise<HostAccounts[]>
  /** The commit pull request `number` of `branch` merged as, in the repository at `dir`, read at its host; none for a repository the module does not answer for. */
  mergeCommit?(dir: string, branch: string, number: number): Promise<MergeLookup | undefined>
  /**
   * What a run in the repository at `dir` gets to work as `login`, one of the module's accounts at
   * its host, else as the account runs use: the account's login and the run's environment for it;
   * in words why not, OpenAgent having no such account among them. `dir` none: a session with no
   * project, whose folder is on no host and which may reach the module's all the same. None for a
   * repository the module does not answer for.
   */
  runAs?(dir: string | undefined, login?: string): Promise<RunAccount | { ok: false; error: string } | undefined>
  /** The people behind these commit emails of the repository at `dir`, as its host knows them; none for a repository the module does not answer for. */
  people?(dir: string, emails: readonly string[]): Promise<HostPerson[] | undefined>
  /** Signing a person in with a login that is their account here too; none for a module that has no such way. */
  signIn?: AccountSignIn
}

/** The account a run works as at a git host: its login, and what the run's environment gets for it. */
export interface RunAccount {
  ok: true
  login: string
  env: Record<string, string>
}

/** A person of a project, as its git host knows them by a commit email: their email, login and picture. */
export interface HostPerson {
  email: string
  login: string
  /** A picture of them: an https address. */
  avatar?: string
}

/** OpenAgent's accounts at one git host that the host still takes. */
export interface HostAccounts {
  host: string
  /** Their logins. */
  logins: string[]
}

/**
 * OpenAgent's accounts at the git hosts, as a module's server part asks for them outside a run, the
 * modules' `account.access` together.
 */
export interface GitAccounts {
  /** OpenAgent's accounts at each host a module answers for, none there too. */
  hosts(): Promise<HostAccounts[]>
  /** The commit pull request `number` of `branch` merged as, in the repository at `dir`, as the first module answering for its host says; not merged where none does. */
  mergeCommit(dir: string, branch: string, number: number): Promise<MergeLookup>
  /**
   * The account a run in the repository at `dir` works as, `login` else the one runs use, as the
   * first module answering for it says; none when no module does. With `dir` none (a session with
   * no project), the first module that gives the account, else the first one's refusal; none when
   * no module answers.
   */
  runAs(dir: string | undefined, login?: string): Promise<RunAccount | { ok: false; error: string } | undefined>
  /** The people behind these commit emails of the repository at `dir`, as the first module answering for it says; nobody where none does. */
  people(dir: string, emails: readonly string[]): Promise<HostPerson[]>
}
