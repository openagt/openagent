import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { repositoryAddress, spellingOfRemote, typedRepository } from '@openagt/git'
import type { GitAccess } from '@openagt/git/plugin'

/**
 * A project added by its repository's address, for a computer that does not have its folder: a
 * server that was just connected has no screen to pick a folder on and no folder to pick. The
 * repository is cloned into `~/projects/<its name>`, in the home of the user OpenAgent runs as,
 * and that folder is then added like any other. Where another repository of that name is there
 * already, its owner goes before its name (`~/projects/openagt-skills`, #3080). Nothing is asked
 * about where: the page says where it went.
 *
 * git clones as one of OpenAgent's accounts at the repository's host (`access`, the account a
 * module gives through `GitPlugin`), never with the
 * person's own logins: their credential helpers are dropped, and an SSH address, which would use
 * their own key, is refused unless the account's settings take it over the web. With no account
 * there, only a public repository can be cloned. git is never let ask a person for a login: a
 * repository it cannot read is refused in words.
 */

/** Where a repository is cloned from and to. */
export interface CloneTarget {
  /** What git is given. */
  url: string
  /** The repository's one name on every machine: see `addressOfRemote`. */
  address: string
  /**
   * The folders it may be cloned into, in `~/projects`, the first one free taken: its name, then
   * its name after as much of its address as tells it from another (`skills`, `openagt-skills`,
   * `github.com-openagt-skills`). Side by side, never `openagt/skills`: a project may be in `openagt`.
   */
  paths: string[]
}

/**
 * Where what a person typed would be cloned to, in the home of the user OpenAgent runs as.
 * Undefined wherever {@link typedRepository} is.
 */
export function cloneTarget(typed: string, home: string = homedir()): CloneTarget | undefined {
  const repository = typedRepository(typed)
  if (!repository) return undefined
  const { url, address } = repository
  // Its host, its owner, its name, in the letters typed.
  const parts = spellingOfRemote(url)!.split('/')
  const paths = parts.map((_, at) => join(home, 'projects', parts.slice(-1 - at).join('-')))
  return { url, address, paths }
}

/** How a clone went: the folder the project is in, and whether it was cloned now or was already there. */
export type Cloned = { ok: true; path: string; cloned: boolean } | { ok: false; error: string }

/** Run git and answer how it ended, with what it said on its error side. */
export type CloneRunner = (args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number) => Promise<{ ok: true } | { ok: false; said: string; timedOut: boolean }>

const nodeCloneRunner: CloneRunner = (args, env, timeoutMs) =>
  new Promise(done => {
    execFile('git', [...args], { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) return done({ ok: true })
      // Stopped for taking too long, not for saying too much.
      const timedOut = (error as { killed?: boolean }).killed === true && (error as { code?: unknown }).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      done({ ok: false, said: String(stderr), timedOut })
    })
  })

/** How long a clone may take: a large repository over a slow line, not a hang. */
const CLONE_TIMEOUT_MS = 15 * 60_000

/** What git says when it has no login that can read a repository. */
const NO_LOGIN = /could not read Username|Authentication failed|terminal prompts disabled|Repository not found/i
/** What git says after every failure, whatever the reason. */
const SAID_EVERY_TIME = /^(Cloning into |Please make sure you have the correct access rights|and the repository exists)/

const NOT_AN_ADDRESS = "is not a repository's address. One looks like github.com/you/project."

/** The address of the repository a person typed, or why what they typed is none. */
export function typedAddress(typed: string): { ok: true; address: string } | { ok: false; error: string } {
  const target = cloneTarget(typed)
  return target ? { ok: true, address: target.address } : { ok: false, error: `"${typed.trim().slice(0, 80)}" ${NOT_AN_ADDRESS}` }
}

export interface CloneOptions {
  home?: string
  run?: CloneRunner
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  /** The account of OpenAgent's the repository is read as: its git settings. None: no login at all. */
  access?: GitAccess
}

/**
 * An account's git settings, read out of its environment (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`,
 * `GIT_CONFIG_VALUE_<n>`) as git's `-c` pairs, so each comes after the person's helpers are dropped;
 * the rest of its environment as it is.
 */
export function accountSettings(access: GitAccess | undefined): { config: [string, string][]; env: Record<string, string> } {
  const env = { ...(access?.env ?? {}) }
  const count = Number(env['GIT_CONFIG_COUNT'] ?? 0)
  const config: [string, string][] = []
  for (let i = 0; i < count; i++) {
    const key = env[`GIT_CONFIG_KEY_${i}`]
    const value = env[`GIT_CONFIG_VALUE_${i}`]
    delete env[`GIT_CONFIG_KEY_${i}`]
    delete env[`GIT_CONFIG_VALUE_${i}`]
    if (key !== undefined && value !== undefined) config.push([key, value])
  }
  delete env['GIT_CONFIG_COUNT']
  return { config, env }
}

/** The clones on their way, by the folder each would first go in: a second ask for the same folder waits for the first. */
const cloning = new Map<string, Promise<Cloned>>()

/**
 * Clone the repository a person typed the address of into the first of its folders
 * ({@link CloneTarget.paths}) that is free. One that already holds this very repository is taken
 * as it is; one that holds anything else is never written over. The clone is made beside those
 * folders and moved there once it is whole: a clone that fails leaves nothing behind, and one on
 * its way is no folder a second ask could take for the project.
 */
export function cloneProject(typed: string, opts: CloneOptions = {}): Promise<Cloned> {
  const target = cloneTarget(typed, opts.home)
  if (!target) return Promise.resolve({ ok: false, error: `"${typed.trim().slice(0, 80)}" ${NOT_AN_ADDRESS}` })
  const first = target.paths[0]!
  const onItsWay = cloning.get(first)
  // The same repository asked for twice: one clone, one answer. Another one of the same name finds that folder taken.
  if (onItsWay) return onItsWay.then(() => cloneProject(typed, opts))
  const made = cloneTo(target, opts).finally(() => cloning.delete(first))
  cloning.set(first, made)
  return made
}

/** Where the repository is on this computer (`here`), else the first of its folders that is free; none when each holds something else. */
async function folderFor({ address, paths }: CloneTarget): Promise<{ path: string; here: boolean } | undefined> {
  const free: string[] = []
  for (const path of paths) {
    if (!(await lstat(path).then(() => true, () => false))) free.push(path)
    else if ((await repositoryAddress(path)) === address) return { path, here: true }
  }
  return free[0] === undefined ? undefined : { path: free[0], here: false }
}

async function cloneTo(target: CloneTarget, opts: CloneOptions): Promise<Cloned> {
  const { url, address, paths } = target
  const noneFree: Cloned = { ok: false, error: `${address} has no folder to go in: ${paths.join(', ')} are there already, and hold something else. Move one away first.` }
  const before = await folderFor(target)
  if (!before) return noneFree
  if (before.here) return { ok: true, path: before.path, cloned: false }
  const ssh = overSsh(url, address, opts)
  if (ssh) return ssh
  const projects = join(opts.home ?? homedir(), 'projects')
  await mkdir(projects, { recursive: true })
  // Beside the folders of the projects, and not taken for one: its name is hidden, and its own each time.
  const making = await mkdtemp(join(projects, `.${basename(paths[0]!)}.cloning-`))
  const dropped = async (answer: Cloned): Promise<Cloned> => {
    await rm(making, { recursive: true, force: true })
    return answer
  }
  const said = await askGit(['clone', '--origin', 'origin', '--', url, making], opts, CLONE_TIMEOUT_MS)
  if (!said.ok) return dropped({ ok: false, error: said.timedOut ? `Cloning ${address} took too long, and was stopped.` : gitRefusal(said.said, address, 'git could not clone it.') })
  // Asked again: a folder that came to be there meanwhile is not written over.
  const place = await folderFor(target)
  if (!place) return dropped(noneFree)
  if (place.here) return dropped({ ok: true, path: place.path, cloned: false })
  try {
    await rename(making, place.path)
  } catch (err) {
    return dropped({ ok: false, error: `The clone could not be moved to ${place.path}: ${err instanceof Error ? err.message : String(err)}` })
  }
  return { ok: true, path: place.path, cloned: true }
}

/**
 * An SSH address would be read with the person's own key: refused, unless the account's settings
 * take that host's SSH addresses over the web, where the account's login is the one asked.
 */
function overSsh(url: string, address: string, opts: CloneOptions): { ok: false; error: string } | undefined {
  if (/^https:\/\//i.test(url)) return undefined
  const host = address.split('/')[0]!
  const rewritten = accountSettings(opts.access).config.some(([key, value]) => key === `url.https://${host}/.insteadOf` && url.startsWith(value))
  if (rewritten) return undefined
  return { ok: false, error: `OpenAgent reads ${address} over SSH only through one of its own accounts, never with your own key. Paste its https:// address${opts.access ? '' : `, or add an account at ${host} in Settings › Accounts`}.` }
}

/** Run git about a repository the way a clone does: over the web only, as the account given or no login, never a question to a person. */
function askGit(args: readonly string[], opts: CloneOptions, timeoutMs: number): ReturnType<CloneRunner> {
  // The person's credential helpers dropped, the keychain's too; the account's in their place.
  const account = accountSettings(opts.access)
  const login = ['-c', 'credential.helper=', ...account.config.flatMap(([key, value]) => ['-c', `${key}=${value}`])]
  return (opts.run ?? nodeCloneRunner)(
    // Over the web only: SSH would use the person's own key, and git never runs a program an address could name.
    [...login, '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', ...args],
    // Never a question to a person, in a terminal or in a window: nobody is there to answer one.
    { ...(opts.env ?? process.env), ...account.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
    opts.timeoutMs ?? timeoutMs,
  )
}

/** What git said when it could not reach the repository, in a person's words. */
function gitRefusal(said: string, address: string, otherwise: string): string {
  const lines = said.split('\n').map(line => line.trim().replace(/^(fatal|error): /i, '')).filter(line => line && !SAID_EVERY_TIME.test(line))
  const words = lines.slice(-2).join(' ') || otherwise
  return NO_LOGIN.test(said) ? `This computer has no account of OpenAgent's that can read ${address}, or there is no such repository: a private one needs one, added in Settings › Accounts. git said: ${words}` : words
}
