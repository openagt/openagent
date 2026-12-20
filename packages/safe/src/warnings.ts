import { sameLogin, type GitAccounts } from '@openagt/hooks'
import { VM_URL } from './address.js'
import { browsersSignedIn, ownLoginWords, ownLogins, type OwnLogin } from './own-logins.js'
import { HOST, readReach, type ReachedRepo } from './reach.js'
import { isAgentLogin, readSafety, type Safety } from './safety.js'
import type { Warning, WarningsArgs } from './warning.js'

// What Settings › Safe and the red bar warn of: on a computer whose VM is on, that agents run
// here; and every GitHub login agents can use here that is not one of their own, each critical, and
// what their accounts were given. Nothing is blocked: it is said. OpenAgent's accounts are the ones
// the modules say (`account.access`). With Safe Mode off, GitHub is looked at for Settings › Safe
// alone: the red bar is on every page and asks every few seconds, and would show none of it. Each
// look is kept.

/** What the warnings look with; a test gives its own. */
export interface WarningsDeps {
  /** OpenAgent's GitHub logins. */
  logins: (accounts: GitAccounts) => Promise<string[]>
  own: (ssh: boolean) => Promise<OwnLogin[]>
  browsers: () => string[]
  reach: (login: string, accounts: GitAccounts) => Promise<ReachedRepo[]>
  now: () => number
}

const realDeps: WarningsDeps = {
  logins: async accounts => (await accounts.hosts()).filter(at => at.host === HOST).flatMap(at => at.logins),
  own: ssh => ownLogins({ ssh }),
  browsers: () => browsersSignedIn(),
  reach: async (login, accounts) => {
    const as = await accounts.runAs(undefined, login)
    if (as === undefined || !as.ok) throw new Error(as?.ok === false ? as.error : `No module gives @${login}.`)
    return readReach(as.env, login)
  },
  now: Date.now,
}

/** How long the logins found here stand before they are looked for again: an hour, and a minute while there is one, so its bar goes soon after it does. */
export const OWN_MS = 60 * 60_000
export const OWN_FOUND_MS = 60_000
/** How long what an account reaches stands: GitHub is asked a page per hundred repositories. */
export const REACH_MS = 10 * 60_000

/** An answer kept for a while: read again behind it once it is old, and awaited only when there is none, or the person asked to look again. `change` edits what is kept, as something done here changed it. */
function keptFor<T>(read: (again: boolean) => Promise<T>, age: (value: T) => number, now: () => number): ((again: boolean) => Promise<T>) & { change: (edit: (value: T) => T) => void } {
  let kept: { value: T; at: number } | undefined
  let reading: Promise<T> | undefined
  const start = (again: boolean): Promise<T> => {
    const mine: Promise<T> = read(again)
      .then(value => ((kept = { value, at: now() }), value))
      .finally(() => {
        if (reading === mine) reading = undefined
      })
    return (reading = mine)
  }
  const answer = async (again: boolean): Promise<T> => {
    if (again) return start(true)
    if (kept === undefined) return reading ?? start(false)
    if (reading === undefined && now() - kept.at > age(kept.value)) void start(false).catch(() => {})
    return kept.value
  }
  return Object.assign(answer, {
    change: (edit: (value: T) => T) => {
      if (kept !== undefined) kept = { ...kept, value: edit(kept.value) }
    },
  })
}

/** On a computer whose VM is on, its own OpenAgent says on every page that agents it runs are not in it. */
export function outsideVm({ vm }: Pick<Safety, 'vm'>): Warning[] {
  if (vm !== 'on') return []
  return [
    {
      id: 'outside-vm',
      critical: true,
      words: "Agents you run here don't run in the VM.",
      detail: 'They can reach your files and logins. Run them in the VM instead.',
      bar: "**NOT SAFE**: agents you run here don't run in the VM.",
      fix: { label: 'Open the VM', href: VM_URL },
    },
  ]
}

/** GitHub's warnings, each look kept for a while; `loggedOut` says the person's `gh` was logged out of a login here, so its warning goes now. */
export function githubWarnings(deps: Partial<WarningsDeps> = {}): ((args: WarningsArgs, accounts: GitAccounts) => Promise<Warning[]>) & { loggedOut: (login: string) => void } {
  const { logins, own, browsers, reach, now } = { ...realDeps, ...deps }
  const here = keptFor(
    async again => ({ logins: await own(again), browsers: browsers() }),
    found => (found.logins.length > 0 ? OWN_FOUND_MS : OWN_MS),
    now,
  )
  // Each account's own: one whose login GitHub takes no more says so, and the others are still said.
  const reached = new Map<string, (again: boolean) => Promise<ReachedRepo[] | 'failed'>>()
  const reachOf = (login: string, accounts: GitAccounts) => {
    let read = reached.get(login)
    if (!read) reached.set(login, (read = keptFor(() => reach(login, accounts).catch(() => 'failed' as const), found => (found === 'failed' ? OWN_FOUND_MS : REACH_MS), now)))
    return read
  }
  const look = async ({ again = false, page = false }: { again?: boolean; page?: boolean }, accounts: GitAccounts): Promise<Warning[]> => {
    if (!page && !readSafety().safeMode) return []
    const theirs = await logins(accounts)
    const [found, reaches] = await Promise.all([here(again), Promise.all(theirs.map(async login => ({ login, reach: await reachOf(login, accounts)(again) })))])
    return [
      ...theirs.filter(login => !isAgentLogin(login)).map((login): Warning => ({ id: `account:${login}`, critical: true, words: `Agents use @${login}, and its name doesn't end in \`-agent\`.`, detail: 'It may be your own account. Add your agents\' own account, named like you-agent, and remove this one.', fix: { label: 'Open accounts', settings: 'accounts' } })),
      // A login of the person's that is their agents' own account in OpenAgent is no login of theirs.
      ...found.logins.filter(({ login }) => login === undefined || !theirs.some(one => isAgentLogin(one) && sameLogin(one, login))).map((login): Warning => ({ id: `${login.place}:${login.login ?? ''}`, critical: true, ...ownLoginWords(login) })),
      ...reaches.flatMap(({ login, reach }) => reachWarning(login, reach)),
      ...found.browsers.map((name): Warning => ({ id: `browser:${name}`, words: `${name} is signed in to GitHub on this computer.`, detail: 'Agents run as you here, so they could use that browser. In a VM or on a second computer, they can\'t.' })),
    ]
  }
  const loggedOut = (login: string) => here.change(found => ({ ...found, logins: found.logins.filter(one => one.place !== 'gh' || one.login === undefined || !sameLogin(one.login, login)) }))
  return Object.assign(look, { loggedOut })
}

/** What one agent's account was given, in a line, with the repositories behind it, each with its access; nothing when it was given none. */
function reachWarning(login: string, reach: ReachedRepo[] | 'failed'): Warning[] {
  const id = `reach:${login}`
  if (reach === 'failed') return [{ id, words: `GitHub didn't say what @${login} can access.`, detail: 'Add its login again if this stays.', fix: { label: 'Open accounts', settings: 'accounts' } }]
  const hidden = reach.filter(repo => repo.private).length
  const written = reach.filter(repo => repo.writes && !repo.own).length
  const reads = hidden > 0 && `read ${counted(hidden, 'private repo')}`
  const writes = written > 0 && `write to ${counted(written, 'repo')} of others`
  const can = [reads, writes].filter(Boolean).join(', and ')
  if (!can) return []
  return [{ id, words: `@${login} can ${can}.`, detail: "If it doesn't need them, remove its access on GitHub.", list: reach.map(repo => `${repo.name} (${repo.private ? 'private' : 'public'}, ${repo.writes ? 'read and write' : 'read only'})`) }]
}

function counted(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}
