import { homedir } from 'node:os'
import { readSecurity, type Security } from '@openagt/hooks'
import { accountDir, accountLogins, accountsRoot, asAccount, nodeGhRunner, unusedLogins } from '@openagt/github'
import type { Warning, WarningsArgs } from './warning.js'
import { browsersSignedIn, ownLoginWords, ownLogins, type OwnLogin } from './own-logins.js'
import { readReach, type Reach } from './reach.js'

// What the page `/secure` and the red bar warn of: on a computer whose VM is on, that agents run
// here; and while Secure Mode is on, the person's own GitHub accounts agents can use here, each
// critical, and what their agents' accounts were given. Off, GitHub is not looked at. Every page
// asks every few seconds, so each look is kept.

/** What the warnings look with; a test gives its own. */
export interface WarningsDeps {
  own: (ssh: boolean) => Promise<OwnLogin[]>
  browsers: () => string[]
  reach: (login: string) => Promise<Reach>
  now: () => number
}

const realDeps: WarningsDeps = {
  own: ssh => ownLogins({ ssh, except: login => accountLogins(accountsRoot()).some(one => one.toLowerCase() === login.toLowerCase()) }),
  browsers: () => browsersSignedIn(),
  reach: login => readReach(asAccount(nodeGhRunner(), accountDir(accountsRoot(), login)), homedir(), login),
  now: Date.now,
}

/** How long the logins found here stand before they are looked for again: an hour, and a minute while there is one, so its bar goes soon after it does. */
export const OWN_MS = 60 * 60_000
export const OWN_FOUND_MS = 60_000
/** How long what an account reaches stands: GitHub is asked a page per hundred repositories. */
export const REACH_MS = 10 * 60_000

/** An answer kept for a while: read again behind it once it is old, and awaited only when there is none, or the person asked to look again. */
function keptFor<T>(read: (again: boolean) => Promise<T>, age: (value: T) => number, now: () => number): (again: boolean) => Promise<T> {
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
  return async again => {
    if (again) return start(true)
    if (kept === undefined) return reading ?? start(false)
    if (reading === undefined && now() - kept.at > age(kept.value)) void start(false).catch(() => {})
    return kept.value
  }
}

/** On a computer whose VM is on, its own OpenAgent says on every page that agents it runs are not in it. */
export function outsideVm({ vm }: Pick<Security, 'vm'>): Warning[] {
  if (vm !== 'on') return []
  return [
    {
      id: 'outside-vm',
      critical: true,
      words: "Agents you run here don't run in the VM.",
      detail: 'They can reach your files and logins. Run them in the VM instead.',
      bar: "**NOT SECURE**: agents you run here don't run in the VM.",
      fix: { label: 'Open the VM', href: 'https://openagent.build' },
    },
  ]
}

/** GitHub's warnings, each look kept for a while. */
export function githubWarnings(deps: Partial<WarningsDeps> = {}): (args: WarningsArgs) => Promise<Warning[]> {
  const { own, browsers, reach, now } = { ...realDeps, ...deps }
  const here = keptFor(
    async again => ({ logins: await own(again), browsers: browsers() }),
    found => (found.logins.length > 0 ? OWN_FOUND_MS : OWN_MS),
    now,
  )
  // Each account's own: one whose login GitHub takes no more says so, and the others are still said.
  const reached = new Map<string, (again: boolean) => Promise<Reach | { failed: true }>>()
  const reachOf = (login: string) => {
    let read = reached.get(login)
    if (!read) reached.set(login, (read = keptFor(() => reach(login).catch(() => ({ failed: true as const })), found => ('failed' in found ? OWN_FOUND_MS : REACH_MS), now)))
    return read
  }
  return async ({ again = false }) => {
    if (!readSecurity().secureMode) return []
    const root = accountsRoot()
    const [found, accounts] = await Promise.all([here(again), Promise.all(accountLogins(root).map(async login => ({ login, reach: await reachOf(login)(again) })))])
    return [
      ...unusedLogins(root).map((login): Warning => ({ id: `account:${login}`, critical: true, words: `@${login} is in OpenAgent, and its name doesn't end in \`-agent\`.`, detail: "OpenAgent doesn't use it in Secure Mode, but agents can still find its login on this computer. Remove it.", fix: { label: 'Open accounts', settings: 'accounts' } })),
      ...found.logins.map((login): Warning => ({ id: `${login.place}:${login.login ?? ''}`, critical: true, ...ownLoginWords(login) })),
      ...accounts.flatMap(({ login, reach }) => reachWarning(login, reach)),
      ...found.browsers.map((name): Warning => ({ id: `browser:${name}`, words: `${name} is signed in to GitHub on this computer.`, detail: 'Agents run as you here, so they could use that browser. In a VM or on a second computer, they can\'t.' })),
    ]
  }
}

/** What one agent's account was given, in a line, with the repositories behind it; nothing when it was given none. */
function reachWarning(login: string, reach: Reach | { failed: true }): Warning[] {
  const id = `reach:${login}`
  if ('failed' in reach) return [{ id, words: `GitHub didn't say what @${login} can access.`, detail: 'Add its login again if this stays.', fix: { label: 'Open accounts', settings: 'accounts' } }]
  const reads = reach.private.length > 0 && `read ${counted(reach.private.length, 'private repo')}`
  const writes = reach.writes.length > 0 && `write to ${counted(reach.writes.length, 'repo')} of others`
  const can = [reads, writes].filter(Boolean).join(', and ')
  if (!can) return []
  return [{ id, words: `@${login} can ${can}.`, detail: "If it doesn't need them, remove its access on GitHub.", list: [...reach.private.map(name => `${name} (private)`), ...reach.writes] }]
}

function counted(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}
