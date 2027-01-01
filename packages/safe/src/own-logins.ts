import { execFile } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { sameLogin } from '@openagt/team'
import { HOST } from './reach.js'
import { changeSafety, readSafety } from './safety.js'

// The person's own GitHub logins that agents can use on this computer: their `gh`, what git keeps
// for github.com, their SSH keys; and the browsers signed in to GitHub. A session works as an account
// of OpenAgent's, but its agent runs as the person's own user, so what their terminal can reach an
// agent can too. Each is asked the way a program of the person's would ask it, and no secret is
// printed, kept or sent anywhere but to GitHub, whose it is.

/** Where a login of the person's was found. */
export type LoginPlace = 'gh' | 'git' | 'ssh'

/** A GitHub login agents can use on this computer: the person's own, unless it is one of OpenAgent's. */
export interface OwnLogin {
  place: LoginPlace
  /** Whose it is; none where GitHub could not be asked. */
  login?: string
}

/** What a program answered: what it printed, whichever way it ended; none when it is not on this computer. */
export type Asked = { stdout: string; stderr: string } | undefined

/** What the checks ask this computer and GitHub with; a test gives its own. */
export interface OwnLoginsDeps {
  /** Run a program as the person would, in their home folder, `input` on its standard input. */
  ask: (command: string, args: readonly string[], input?: string) => Promise<Asked>
  /** The login GitHub says `token` is; none when it takes it no more; throws when GitHub cannot be reached. */
  whose: (token: string) => Promise<string | undefined>
}

/** How long one program may take: GitHub answers in a second, and a key's owner may be asked for a touch. */
const ASK_MS = 30_000

/**
 * The environment the programs are asked in: the person's own, without what an OpenAgent run puts
 * in it (an account's token and folder, git settings), and with nothing that opens a question: a
 * check never asks for a password.
 */
function ownEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const own = { ...env }
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GIT_CONFIG_COUNT']) delete own[name]
  return { ...own, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', GH_PROMPT_DISABLED: '1' }
}

export const ownLoginsDeps: OwnLoginsDeps = {
  ask: (command, args, input) =>
    new Promise(resolve => {
      const child = execFile(command, args, { cwd: homedir(), env: ownEnv(), timeout: ASK_MS }, (err, stdout, stderr) => resolve((err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? undefined : { stdout: String(stdout), stderr: String(stderr) }))
      child.stdin?.on('error', () => {})
      child.stdin?.end(input ?? '')
    }),
  whose: async token => {
    const answered = await fetch('https://api.github.com/user', { headers: { authorization: `token ${token}`, 'user-agent': 'openagent' }, signal: AbortSignal.timeout(ASK_MS) })
    if (answered.status === 401) return undefined
    if (!answered.ok) throw new Error(`GitHub answered ${answered.status}`)
    const { login } = (await answered.json()) as { login?: unknown }
    return typeof login === 'string' && isGithubLogin(login) ? login : undefined
  },
}

// `gh auth status` says one line per account it keeps, the active one and the others: "Logged in to github.com account ann (keyring)",
// "as ann" before gh 2.40, and "Timeout trying to log in to…" with no network. One whose token GitHub takes no more "Failed to log in": no login.
const GH_ACCOUNT = /(?:Logged in to|Timeout trying to log in to) github\.com (?:account|as) ([A-Za-z0-9-]+)/g

/** The logins the person's own `gh` keeps for GitHub. */
export async function ghLogins({ ask }: Pick<OwnLoginsDeps, 'ask'> = ownLoginsDeps): Promise<string[]> {
  const said = await ask('gh', ['auth', 'status', '--hostname', HOST])
  return said ? [...new Set([...`${said.stdout}\n${said.stderr}`.matchAll(GH_ACCOUNT)].map(found => found[1]!))] : []
}

/**
 * Log the person's `gh` out of `login` on GitHub: it forgets its token (a recent `gh` revokes it
 * too), and keeps the other accounts. Throws what `gh` said when it still keeps it.
 */
export async function ghSignOut(login: string, deps: Pick<OwnLoginsDeps, 'ask'> = ownLoginsDeps): Promise<void> {
  // Named as `gh` keeps it: GitHub's logins have no case, `gh`'s names of them have.
  const kept = (await ghLogins(deps)).find(one => sameLogin(one, login))
  if (kept === undefined) throw new Error(`\`gh\` is not signed in to @${login} on this computer.`)
  const said = await deps.ask('gh', ['auth', 'logout', '--hostname', HOST, '--user', kept])
  if (!said) throw new Error('`gh` is not on this computer.')
  if ((await ghLogins(deps)).some(one => sameLogin(one, login))) throw new Error(said.stderr.trim().split('\n').at(-1) || `\`gh\` is still signed in to @${login}.`)
}

/**
 * What git itself keeps for github.com (a keychain, a file), whose login it is: none when git
 * answers with the token of the person's `gh`, which is said as theirs.
 */
async function gitLogin({ ask, whose }: OwnLoginsDeps): Promise<OwnLogin | undefined> {
  const said = await ask('git', ['credential', 'fill'], `protocol=https\nhost=${HOST}\n\n`)
  const value = (key: string) => said?.stdout.split('\n').find(line => line.startsWith(`${key}=`))?.slice(key.length + 1)
  const token = value('password')
  if (!token) return undefined
  const gh = await ask('gh', ['auth', 'token', '--hostname', HOST])
  if (gh?.stdout.trim() === token) return undefined
  const named = value('username')
  try {
    const login = await whose(token)
    return login === undefined ? undefined : { place: 'git', login }
  } catch {
    // GitHub is not reached: the login git keeps beside it says whose, where it is one.
    return { place: 'git', ...(named !== undefined && isGithubLogin(named) ? { login: named } : {}) }
  }
}

/** The account GitHub greets the person's SSH keys as; none where it takes none of them. The server's own key is not looked at, and not kept: only the greeting is read. */
async function sshLogin({ ask }: OwnLoginsDeps): Promise<OwnLogin | undefined> {
  const said = await ask('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', `git@${HOST}`])
  const login = /^Hi ([A-Za-z0-9-]+)!/m.exec(`${said?.stdout ?? ''}\n${said?.stderr ?? ''}`)?.[1]
  return login === undefined ? undefined : { place: 'ssh', login }
}

/**
 * The GitHub logins agents can use here. SSH is asked only with `ssh`: a key held by a password
 * manager or a hardware key asks the person at each use. What it answered is kept (the safety
 * file's `sshLogin`), and said until it is asked again.
 */
export async function ownLogins({ ssh, env = process.env }: { ssh: boolean; env?: NodeJS.ProcessEnv }, deps: OwnLoginsDeps = ownLoginsDeps): Promise<OwnLogin[]> {
  const kept = readSafety(env).sshLogin
  const [gh, git, key] = await Promise.all([ghLogins(deps), gitLogin(deps), ssh ? sshLogin(deps) : kept !== undefined && isGithubLogin(kept) ? ({ place: 'ssh', login: kept } as const) : undefined])
  if (ssh && key?.login !== kept) changeSafety({ sshLogin: key?.login }, env)
  return [...gh.map((login): OwnLogin => ({ place: 'gh', login })), ...(git ? [git] : []), ...(key ? [key] : [])]
}

/** Whether `login` has the shape of a GitHub login. */
function isGithubLogin(login: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)
}

/** One line for each login found, with how it is ended. */
export function ownLoginWords({ place, login }: OwnLogin): { words: string; detail: string } {
  const whose = login !== undefined ? `@${login}` : 'your GitHub account'
  switch (place) {
    case 'gh':
      return { words: `Agents can use ${whose}: \`gh\` is signed in on this computer.`, detail: 'Run `gh auth logout` in a terminal.' }
    case 'git':
      return { words: `Agents can use ${whose}: git keeps its login on this computer.`, detail: `Run \`printf 'protocol=https\\nhost=${HOST}\\n\\n' | git credential reject\` in a terminal.` }
    case 'ssh':
      return { words: `Agents can use ${whose}: GitHub accepts an SSH key on this computer.`, detail: `Remove the key from this computer, or from https://${HOST}/settings/keys.` }
  }
}

// The browsers: whether one is signed in to GitHub, by the cookie that holds its session. The
// cookie's value is never read: a browser keeps it sealed, and whose session it is stays unknown.

interface Browser {
  name: string
  /** Where its profiles are, under the person's home folder: each system's, and each way it is packaged. */
  folders: readonly string[]
  kind: 'chrome' | 'firefox'
}

const MAC = 'Library/Application Support'
/** The browsers looked at: Safari's cookies are shut to every other program. */
const BROWSERS: readonly Browser[] = [
  { name: 'Chrome', kind: 'chrome', folders: ['.config/google-chrome', '.var/app/com.google.Chrome/config/google-chrome', `${MAC}/Google/Chrome`] },
  { name: 'Chromium', kind: 'chrome', folders: ['.config/chromium', 'snap/chromium/common/chromium', '.var/app/org.chromium.Chromium/config/chromium', `${MAC}/Chromium`] },
  { name: 'Brave', kind: 'chrome', folders: ['.config/BraveSoftware/Brave-Browser', 'snap/brave/current/.config/BraveSoftware/Brave-Browser', '.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser', `${MAC}/BraveSoftware/Brave-Browser`] },
  { name: 'Edge', kind: 'chrome', folders: ['.config/microsoft-edge', '.var/app/com.microsoft.Edge/config/microsoft-edge', `${MAC}/Microsoft Edge`] },
  { name: 'Vivaldi', kind: 'chrome', folders: ['.config/vivaldi', `${MAC}/Vivaldi`] },
  { name: 'Arc', kind: 'chrome', folders: [`${MAC}/Arc/User Data`] },
  { name: 'Firefox', kind: 'firefox', folders: ['.mozilla/firefox', '.config/mozilla/firefox', 'snap/firefox/common/.mozilla/firefox', '.var/app/org.mozilla.firefox/.mozilla/firefox', `${MAC}/Firefox/Profiles`] },
]

/** When a cookie of Chrome's ends: microseconds since 1601, more than a number of JavaScript's holds, so SQLite compares it. */
const CHROME_SESSION = `SELECT 1 FROM cookies WHERE host_key IN ('github.com', '.github.com') AND name = 'user_session' AND (expires_utc = 0 OR expires_utc > (CAST(strftime('%s', 'now') AS INTEGER) + 11644473600) * 1000000) LIMIT 1`
/** Firefox's: in seconds since 1970, in milliseconds since its version 142. */
const FIREFOX_SESSION = `SELECT 1 FROM moz_cookies WHERE host IN ('github.com', '.github.com') AND name = 'user_session' AND (CASE WHEN expiry > 100000000000 THEN expiry / 1000 ELSE expiry END) > CAST(strftime('%s', 'now') AS INTEGER) LIMIT 1`

/** The browsers of this computer signed in to GitHub, by name, each once. */
export function browsersSignedIn(home: string = homedir()): string[] {
  return BROWSERS.filter(({ folders, kind }) => folders.some(folder => cookieFiles(join(home, folder)).some(file => hasSession(file, kind === 'chrome' ? CHROME_SESSION : FIREFOX_SESSION)))).map(browser => browser.name)
}

/** The cookies file of each profile in a browser's folder. */
function cookieFiles(folder: string): string[] {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names.flatMap(name => ['Cookies', 'Network/Cookies', 'cookies.sqlite'].map(file => join(folder, name, file))).filter(isFile)
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** The part of Node's SQLite a check takes: older types than the Node it runs on know none of it. */
interface Sqlite {
  DatabaseSync: new (path: URL, options: { readOnly: true }) => { prepare(sql: string): { get(): unknown }; close(): void }
}

/**
 * Whether the query finds a row in a browser's cookies file. The file is opened as one nothing
 * writes to (`immutable`): a browser that runs holds its lock all along, and nothing of it is
 * changed by the look. A file that cannot be read that way, as one caught halfway through a write,
 * says nothing.
 */
function hasSession(file: string, query: string): boolean {
  const { DatabaseSync } = (process as unknown as { getBuiltinModule(name: string): Sqlite }).getBuiltinModule('node:sqlite')
  const address = pathToFileURL(file)
  address.searchParams.set('immutable', '1')
  try {
    const cookies = new DatabaseSync(address, { readOnly: true })
    try {
      return cookies.prepare(query).get() !== undefined
    } finally {
      cookies.close()
    }
  } catch {
    return false
  }
}
