// `@openagt/git/plugin`: the accounts at a git host, which a module that keeps some gives, and
// what git work asks of them (#3194). It imports nothing, so a module stays quick to load.

/** The modules on, as `@openagt/plugins` hands them (`PackagePlugins`), said here by what is used of them: that package is built on this one. */
export interface GitHostModules {
  on(): Promise<({ readonly name: string } & Partial<GitPlugin>)[]>
  report(module: string, call: string, error: unknown): void
}

/** What git work outside a session takes to reach a remote as an account: cloning a project, listing a remote's branches. */
export interface GitAccess {
  /** Variables for git's environment: its credential settings, and who commits. */
  env: Record<string, string>
}

/** Where a pull request stands on the git host: still being asked, or answered (with its merge commit when merged, and the last commit of the branch it merged, when the git host says it). */
export type MergeLookup = { pending: true } | { pending: false; commit?: string; head?: string }

/** A branch pushed as an account: with the fork it went to when not the project itself; or why not, in words for a person. */
export type PushedAs = { ok: true; fork?: string } | { ok: false; error: string }

/** The account a session works as at a git host: its login, and what the session's environment gets for it. */
export interface SessionAccount {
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

/** The accounts a module keeps, used outside a session. */
export interface AccountAccess {
  /** How to reach `remote`, an https address, as the account this computer picked; none when no account of the module's is for it. */
  git?(remote: string): Promise<GitAccess | undefined>
  /** OpenAgent's accounts at each git host the module answers for, none there too: what tells a host a module answers for. */
  hosts?(): Promise<HostAccounts[]>
  /** The commit pull request `number` of `branch` merged as, in the repository at `dir`, read at its host; none for a repository the module does not answer for. */
  mergeCommit?(dir: string, branch: string, number: number): Promise<MergeLookup | undefined>
  /**
   * What a session in the repository at `dir` gets to work as `login`, one of the module's accounts at
   * its host, else as the account sessions use: the account's login and the session's environment for
   * it; in words why not, OpenAgent having no such account among them. `dir` none: a session with no
   * project, whose folder is on no host and which may reach the module's all the same. None for a
   * repository the module does not answer for.
   */
  runAs?(dir: string | undefined, login?: string): Promise<SessionAccount | { ok: false; error: string } | undefined>
  /** The people behind these commit emails of the repository at `dir`, as its host knows them; none for a repository the module does not answer for. */
  people?(dir: string, emails: readonly string[]): Promise<HostPerson[] | undefined>
  /**
   * Push `branch` of the repository at `dir`, as a person's press of the dashboard's pushes it, as
   * the account this computer picked, where that account pushes: the project itself, or the
   * account's fork, made ready, where the account cannot write to the project. None for a
   * repository the module does not answer for.
   */
  push?(dir: string, branch: string): Promise<PushedAs | undefined>
}

/** What a module gives git (#3220): `defineModule<GitPlugin>({ ..., git: { accounts } })`. */
export interface GitPlugin {
  git: {
    /** The accounts it keeps at a git host: github gives OpenAgent's GitHub accounts. */
    accounts?: AccountAccess
  }
}

/** OpenAgent's accounts at the git hosts: every module's (`GitPlugin`), as one. */
export interface GitAccounts {
  /** How git reaches `remote`, an https address, as an account: the first module with one for it says; none where no module has one. */
  git(remote: string): Promise<GitAccess | undefined>
  /** OpenAgent's accounts at each host a module answers for, none there too. */
  hosts(): Promise<HostAccounts[]>
  /** The commit pull request `number` of `branch` merged as, in the repository at `dir`, as the first module answering for its host says; not merged where none does. */
  mergeCommit(dir: string, branch: string, number: number): Promise<MergeLookup>
  /**
   * The account a session in the repository at `dir` works as, `login` else the one sessions use, as
   * the first module answering for it says; none when no module does. With `dir` none (a session with
   * no project), the first module that gives the account, else the first one's refusal; none when
   * no module answers.
   */
  runAs(dir: string | undefined, login?: string): Promise<SessionAccount | { ok: false; error: string } | undefined>
  /** The people behind these commit emails of the repository at `dir`, as the first module answering for it says; nobody where none does. */
  people(dir: string, emails: readonly string[]): Promise<HostPerson[]>
  /** Push `branch` of the repository at `dir` as the first module answering for it does, its account's fork made ready where it pushes there; none where no module does. */
  push(dir: string, branch: string): Promise<PushedAs | undefined>
}

/** OpenAgent's accounts at the git hosts, asked of the modules on in the distribution's order. One that throws is passed over. */
export function gitAccountsOf(plugins: GitHostModules): GitAccounts {
  const keepers = async (): Promise<{ name: string; accounts: AccountAccess }[]> =>
    (await plugins.on()).flatMap(module => (module.git?.accounts ? [{ name: module.name, accounts: module.git.accounts }] : []))
  const report = (module: string, error: unknown): void => plugins.report(module, 'git.accounts', error)
  /** What each module's accounts answer `ask`, asked one after the other: none of one that throws, which `failed` may answer for. */
  async function* answers<A>(ask: (accounts: AccountAccess) => Promise<A | undefined> | undefined, failed?: (error: unknown) => A): AsyncGenerator<A> {
    for (const { name, accounts } of await keepers()) {
      let answer: A | undefined
      try {
        answer = await ask(accounts)
      } catch (error) {
        report(name, error)
        answer = failed?.(error)
      }
      if (answer !== undefined) yield answer
    }
  }
  const first = async <A>(...asked: Parameters<typeof answers<A>>): Promise<A | undefined> => {
    for await (const answer of answers(...asked)) return answer
    return undefined
  }
  return {
    git: remote => first(accounts => accounts.git?.(remote)),
    async hosts() {
      const said = await Promise.all(
        (await keepers()).map(async ({ name, accounts }) => {
          try {
            return (await accounts.hosts?.()) ?? []
          } catch (error) {
            report(name, error)
            return []
          }
        }),
      )
      return said.flat()
    },
    mergeCommit: async (dir, branch, number) => (await first(accounts => accounts.mergeCommit?.(dir, branch, number))) ?? { pending: false },
    async runAs(dir, login) {
      let refused: { ok: false; error: string } | undefined
      for await (const answer of answers(accounts => accounts.runAs?.(dir, login))) {
        if (answer.ok || dir !== undefined) return answer
        refused ??= answer
      }
      return refused
    },
    people: async (dir, emails) => (await first(accounts => accounts.people?.(dir, emails))) ?? [],
    // A module that answers for the repository and failed: said, never left to a push to the wrong place.
    push: (dir, branch) => first<PushedAs>(accounts => accounts.push?.(dir, branch), error => ({ ok: false, error: error instanceof Error ? error.message : String(error) })),
  }
}
