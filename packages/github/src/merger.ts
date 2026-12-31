import type { TeamCaller } from '@openagt/team'
import { cachedRead } from './cache.js'
import { homeUrlFor } from './home.js'
import { cliAnswer, githubAccounts } from './host-accounts.js'
import { accountsFor } from './team.js'

// Which of OpenAgent's GitHub accounts on this machine merges a pull request of a repository: a
// merge needs write access, and no ruleset that forbids it (`may-merge.ts`). An account that can
// only read (an agent account working through its fork), or that a ruleset keeps out, is refused by
// GitHub with a line no person should have to read. The bar asks before it offers Merge PR: it names
// the account that will merge, or sends the person to GitHub and says why.

/** Who merges into a repository from here: the account, or none, with the accounts asked and the repository. */
export type Merger = { login: string } | NoMerger

/** No account here merges into `repo`: each one asked, with the name of the ruleset that forbids it, none for one without write access. */
export interface NoMerger {
  none: { login: string; ruleset?: string }[]
  repo: string
}

/** How long what GitHub said of an account's access to a repository stands: it changes when someone is added to the project. */
export const ACCESS_FRESH_MS = 10 * 60_000

/** Whether `login` may merge into `base` (default: the default branch) of the repository at `cwd` (`github may-merge`), as GitHub last said; throws when GitHub did not say. */
async function mayMerge(home: string, login: string, base: string | undefined, cwd: string): Promise<{ merge: boolean; repo: string; ruleset?: string }> {
  const read = await cachedRead(
    ['may-merge', home, login.toLowerCase(), base ?? ''].join('\0'),
    async () => {
      const said = await cliAnswer(['may-merge', `--user=${login}`, ...(base !== undefined ? [`--base=${base}`] : [])], cwd)
      if (!said.ok) throw new Error(said.error)
      const { merge, repo, ruleset } = said.output as { merge?: unknown; repo?: unknown; ruleset?: { name: string } }
      return { merge: merge === true, repo: typeof repo === 'string' ? repo : home.slice('https://github.com/'.length), ...(ruleset !== undefined ? { ruleset: ruleset.name } : {}) }
    },
    { ttlMs: ACCESS_FRESH_MS, wait: true },
  )
  if (read.value === undefined) throw new Error(`GitHub did not say whether @${login} may merge here`)
  return read.value
}

/**
 * Who merges a pull request into `base` (default: the default branch) of the repository at `cwd`: the account runs use (the caller's own, on a
 * machine shared by a team) where it may, else the first other one that may; none where no account
 * here may. Unknown (undefined) for a repository not on GitHub, with no account, or where GitHub did
 * not say of an account that it may and did not say of every one that it may not.
 */
export async function mergerOf(cwd: string, base: string | undefined, caller: TeamCaller | undefined): Promise<Merger | undefined> {
  const home = await homeUrlFor(cwd)
  if (home === undefined) return undefined
  const accounts = accountsFor(await githubAccounts(), caller).accounts.filter(account => account.ok)
  const logins = [...accounts.filter(account => account.runs), ...accounts.filter(account => !account.runs)].map(account => account.login)
  if (logins.length === 0) return undefined
  let repo = home.slice('https://github.com/'.length)
  let unknown = false
  const none: NoMerger['none'] = []
  for (const login of logins) {
    const said = await mayMerge(home, login, base, cwd).catch(() => undefined)
    if (said === undefined) unknown = true
    else if (said.merge) return { login }
    else {
      repo = said.repo
      none.push({ login, ...(said.ruleset !== undefined ? { ruleset: said.ruleset } : {}) })
    }
  }
  return unknown ? undefined : { none, repo }
}

/** Why no account here merges, in plain words, for the pull request `number`. */
export function noMergerWords({ none, repo }: NoMerger, number: number): { note: string; why: string } {
  const elsewhere = 'Merge it on GitHub with an account that can.'
  const reason = (ruleset: string | undefined): string => (ruleset !== undefined ? `is forbidden to merge by the ruleset “${ruleset}” of ${repo}` : `has no write access to ${repo}`)
  const [only, ...more] = none
  if (only !== undefined && more.length === 0) {
    return {
      note: `@${only.login} can’t merge here`,
      why: `@${only.login}, the GitHub account OpenAgent works as here, ${reason(only.ruleset)}, so it can’t merge PR #${number}. ${elsewhere}`,
    }
  }
  const note = 'no account here can merge'
  if (none.every(account => account.ruleset === undefined)) {
    const named = none.map(account => `@${account.login}`).join(', ')
    return { note, why: `None of OpenAgent’s GitHub accounts here (${named}) has write access to ${repo}, so none can merge PR #${number}. ${elsewhere}` }
  }
  const each = none.map(account => `@${account.login} ${reason(account.ruleset)}`).join('; ')
  return { note, why: `None of OpenAgent’s GitHub accounts here can merge PR #${number}: ${each}. ${elsewhere}` }
}

/** GitHub's refusal of a merge for want of access: what is said in {@link noMergerWords}' words instead. gh ends any refusal of a merge with `(mergePullRequest)`, which says nothing of why. */
export function isAccessRefusal(error: string): boolean {
  return /correct permissions|must have (?:write|push|admin) access|not authorized|Resource not accessible/i.test(error)
}
