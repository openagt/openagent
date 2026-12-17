import { homedir } from 'node:os'
import { callerNow, readSecurity, type HostAccounts } from '@openagt/hooks'
import { HOST } from './accounts.js'
import { readAccounts, runCli, type CliDeps, type GithubAccounts } from './cli.js'
import { accountsFor } from './team.js'

// OpenAgent's GitHub accounts as the dashboard and the other modules ask for them outside a run:
// the Accounts page's list, and the accounts a listing of repositories is asked as. gh asks
// GitHub who each account is (most of a second), so a read is answered at once with the last answer
// while the accounts are read again behind it; a press that changes them throws the last answer away.

/** What one of the package's commands answered, run in this process: its JSON, or the line it refused with. */
export type CliAnswer = { ok: true; output: unknown } | { ok: false; error: string }

/** What a press's command runs with instead of the real services (a scripted gh); swapped in tests. */
export const cliWiring: { deps: CliDeps } = { deps: {} }

/** Run one of the package's commands in this process, in `cwd` (the person's home folder when unsaid), as a press of the dashboard's does; `deps` adds to its services. */
export async function cliAnswer(args: string[], cwd: string = homedir(), deps: CliDeps = {}): Promise<CliAnswer> {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(args, { cwd, stdout: line => out.push(line), stderr: line => err.push(line) }, { ...cliWiring.deps, ...deps })
  if (code !== 0) return { ok: false, error: err.at(-1)?.trim() || `github ${args[0] ?? ''} failed` }
  try {
    return { ok: true, output: JSON.parse(out.join('\n')) as unknown }
  } catch {
    return { ok: false, error: `github ${args[0] ?? ''} printed no JSON` }
  }
}

/** What reads the accounts; swapped in tests. */
export const accountsWiring: { read: () => Promise<GithubAccounts> } = { read: () => readAccounts(homedir()) }

let last: GithubAccounts | undefined
/** When the last answer was read. */
let lastAt = 0
let reading: Promise<GithubAccounts> | undefined
/** Whether Secure Mode was on when the last answer was asked for: switched since, it lists accounts that are none to use, or leaves some out. */
let lastSecure = false

/**
 * How old the last answer may be before an ask reads the accounts again behind it: a read asks
 * GitHub once per account, and the asks come every few seconds (each push, each listing).
 */
export const ACCOUNTS_FRESH_MS = 60_000

/**
 * OpenAgent's GitHub accounts: the last answer when there is one, the accounts read again behind it
 * once it is a minute old. While a login is under way, every ask waits for a read: the person may
 * say yes at GitHub at any moment, and the dialog that waits for it must see the account then, not
 * when the last answer has aged a minute.
 */
export async function githubAccounts(now: number = Date.now()): Promise<GithubAccounts> {
  const secure = readSecurity().secureMode
  if (secure !== lastSecure) {
    lastSecure = secure
    accountsChanged()
  }
  if (last?.loggingIn !== undefined) return reading ?? readAgain(now)
  if (last !== undefined && now - lastAt < ACCOUNTS_FRESH_MS) return last
  const read = reading ?? readAgain(now)
  if (last === undefined) return read
  // Its answer is for the next ask; a read that failed leaves the last answer standing.
  read.catch(() => undefined)
  return last
}

/**
 * Read the accounts, an ask at `now` having found the last answer too old. Its answer is the last
 * one only if it is still the read under way when it lands: no press came since. Its age is counted
 * from the ask, on the clock the ask is on: the answer says what the accounts were then at the
 * latest, and a clock read again when it lands made it younger than the asks that followed.
 */
function readAgain(now: number): Promise<GithubAccounts> {
  const read: Promise<GithubAccounts> = accountsWiring
    .read()
    .then(answer => {
      if (reading === read) {
        last = answer
        lastAt = now
      }
      return answer
    })
    .finally(() => {
      if (reading === read) reading = undefined
    })
  reading = read
  return read
}

/** A press changed the accounts: what is answered after it is read after it, not by a read already under way. */
export function accountsChanged(): void {
  last = undefined
  reading = undefined
}

/** OpenAgent's GitHub accounts that GitHub still takes. */
export async function hostAccounts(): Promise<HostAccounts[]> {
  // On a machine shared by a team, the person's accounts and the shared ones, their runs' one first among them (team.ts).
  const read = accountsFor(await githubAccounts(), callerNow())
  return [{ host: HOST, logins: read.accounts.filter(account => account.ok).map(account => account.login) }]
}

