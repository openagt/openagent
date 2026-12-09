import { spawn } from 'node:child_process'
import { existsSync, openSync, closeSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { BUILT_MARK, MAIN, buildFolder, buildsOf, git, headOf, pointAt } from './checkout.js'
import { addressOfRemote, originUrl } from '@openagt/hooks'
import { errorMessage } from '../error-message.js'

/**
 * The update of an OpenAgent run from a git checkout (#2452): origin's main fetched and, when it
 * moved past what runs, installed and built in a folder of its own (`checkout.ts`), never in the
 * one the running server serves from; then the checkout points at it, and OpenAgent starts again
 * into it. A build that fails changes nothing: the server goes on as it was, and the failure is
 * said with the end of its log.
 */

/** Where an update stands. */
export type UpdateStep =
  /** None asked since this OpenAgent started. */
  | { step: 'idle' }
  /** Fetching origin's main. */
  | { step: 'checking' }
  /** Installing and building `commit`, since `since` (ISO). */
  | { step: 'building'; commit: string; since: string }
  /** Built: OpenAgent stops its sessions where they can go on and starts again into `commit`. */
  | { step: 'restarting'; commit: string }
  /** Built, and this OpenAgent cannot start itself again (no launcher started it): its next start runs `commit`. */
  | { step: 'built'; commit: string }
  /** What runs is origin's main, as of `at`. */
  | { step: 'current'; at: string }
  /** Origin's main is `commit`, `behind` commits past what runs, as of `at`: an update would build it. */
  | { step: 'available'; commit: string; behind: number; at: string }
  /** It failed at `at`, and nothing changed: why, and the end of the build's log, kept at `logFile`; `commit`, the one whose build failed. */
  | { step: 'failed'; error: string; at: string; commit?: string; log?: string; logFile?: string }

/** An update as the page and the command read it: the commit that runs, and the update's step. */
export interface CheckoutUpdate {
  commit: string
  state: UpdateStep
}

export interface CheckoutUpdater {
  read(): Promise<CheckoutUpdate>
  /**
   * Look at origin's main without building: resolves with `current` or `available`, or the failure
   * to look. An update under way, or one starting OpenAgent again, is not disturbed: its step is the answer. A build of origin's main
   * that failed, or that waits for a start, stays said while main has not moved.
   */
  check(): Promise<UpdateStep>
  /**
   * Start an update, unless one is under way: resolves with its step once it settled. An automatic
   * one (`keep-latest.ts`) does not build again the commit whose build failed: it waits for the next.
   */
  update(how?: { auto?: boolean }): Promise<UpdateStep>
  /** The commits an update from `from` to `to` brought, newest first: none when either is no commit this repository has. */
  commits(from: string, to: string): Promise<UpdateCommit[]>
}

/** A commit an update brought, as a session's page lists it under "What changed": the pull request its title ends with, linked, when its repository is on GitHub. */
export interface UpdateCommit {
  hash: string
  title: string
  pr?: { number: number; url: string }
}

/** The most commits one update lists. */
const COMMITS_MAX = 200

/** A commit as a caller names it: a full or short hash, never an option git would take. */
const COMMIT = /^[0-9a-f]{7,64}$/

/** The pull request a squash merge's title names last: "Fix it (#2630) (#2632)" is #2632's. */
const PULL = /\(#(\d+)\)\s*$/

/** Run a command in `cwd`, its output appended to `log`; rejects when it fails. */
export type Exec = (command: string, args: string[], cwd: string, log: string) => Promise<void>

export interface CheckoutUpdaterOptions {
  /** The checkout OpenAgent was started from: the one that points at the build to run. */
  home: string
  /** The folder the running code is in: the checkout, or the build it points at. */
  running: string
  /** Ends this OpenAgent for its launcher to start it again; none when nothing would (`launcher.ts`). */
  restart?: () => void
  /** How a build's commands run. */
  exec?: Exec
  /** The commands that install and build a checkout: pnpm's, as the repository says. */
  commands?: readonly (readonly [string, readonly string[]])[]
  /** Where each step is said: the server's log. */
  log?: (line: string) => void
  now?: () => Date
}

/** How a checkout is installed and built: as AGENTS.md says, the lockfile as it is. */
export const BUILD_COMMANDS: readonly (readonly [string, readonly string[]])[] = [
  ['pnpm', ['install', '--frozen-lockfile']],
  ['pnpm', ['build']],
]

/** How long one command of a build may take. */
const COMMAND_MS = 20 * 60_000

/** How many lines of the log a failure shows. */
const LOG_LINES = 30

export function checkoutUpdater(opts: CheckoutUpdaterOptions): CheckoutUpdater {
  const exec = opts.exec ?? execLogged
  const commands = opts.commands ?? BUILD_COMMANDS
  const log = opts.log ?? (() => {})
  const now = opts.now ?? (() => new Date())
  let state: UpdateStep = { step: 'idle' }
  let job: Promise<UpdateStep> | undefined
  /** The commit whose build failed last. */
  let broken: string | undefined
  /** A look at origin's main under way: an update waits for it, so two fetches never race on the same ref. */
  let looking: Promise<UpdateStep> | undefined

  const set = (next: UpdateStep): UpdateStep => {
    state = next
    return next
  }

  /** Origin's main fetched: its commit. */
  const fetchMain = async (): Promise<string> => {
    await git(opts.home, ['fetch', '--quiet', 'origin', MAIN])
    return git(opts.home, ['rev-parse', `refs/remotes/origin/${MAIN}`])
  }

  /** How many commits of origin's main `target` what runs lacks: none when it runs main, or main and commits of its own past it. */
  const behindOf = async (target: string): Promise<number> => Number(await git(opts.home, ['rev-list', '--count', `${await headOf(opts.running)}..${target}`]))

  const look = async (): Promise<UpdateStep> => {
    try {
      const target = await fetchMain()
      const behind = await behindOf(target)
      // An update that started meanwhile, or one starting OpenAgent again, says more than this look.
      if (job || state.step === 'restarting') return state
      if (behind === 0) return set({ step: 'current', at: now().toISOString() })
      if ((state.step === 'failed' || state.step === 'built') && state.commit === target) return state
      return set({ step: 'available', commit: target, behind, at: now().toISOString() })
    } catch (err) {
      if (job) return state
      return set({ step: 'failed', error: `Could not look at origin’s main: ${errorMessage(err)}`, at: now().toISOString() })
    }
  }

  const run = async (auto: boolean): Promise<UpdateStep> => {
    const before = state
    set({ step: 'checking' })
    let logFile: string | undefined
    let target: string | undefined
    try {
      await looking
      target = await fetchMain()
      if ((await behindOf(target)) === 0) return set({ step: 'current', at: now().toISOString() })
      if (auto && target === broken) return set(before)
      const builds = await buildsOf(opts.home)
      const folder = buildFolder(builds, target)
      if (!existsSync(join(folder, BUILT_MARK))) {
        set({ step: 'building', commit: target, since: now().toISOString() })
        log(`[openagent] update: building ${short(target)} in ${folder}`)
        logFile = `${folder}.log`
        await build(opts.home, folder, target, logFile, commands, exec).catch((err: unknown) => {
          broken = target
          throw err
        })
      }
      await pointAt(opts.home, target)
      // The builds no checkout runs any more go: the one that runs stays until the next update, for the sessions it started.
      await dropBuilds(opts.home, builds, [target, basename(opts.running)])
      if (!opts.restart) return set({ step: 'built', commit: target })
      log(`[openagent] update: starting again into ${short(target)}`)
      set({ step: 'restarting', commit: target })
      opts.restart()
      return state
    } catch (err) {
      const tail = logFile !== undefined ? await logTail(logFile) : undefined
      log(`[openagent] update failed: ${errorMessage(err)}`)
      return set({ step: 'failed', error: errorMessage(err), at: now().toISOString(), ...(target !== undefined ? { commit: target } : {}), ...(tail ? { log: tail } : {}), ...(logFile !== undefined ? { logFile } : {}) })
    }
  }

  return {
    async read() {
      return { commit: await headOf(opts.running), state }
    },
    check() {
      if (job || state.step === 'restarting') return Promise.resolve(state)
      looking ??= look().finally(() => {
        looking = undefined
      })
      return looking
    },
    async commits(from, to) {
      if (!COMMIT.test(from) || !COMMIT.test(to)) return []
      const out = await git(opts.home, ['log', '--format=%H%x1f%s', `--max-count=${COMMITS_MAX}`, `${from}..${to}`]).catch(() => '')
      const address = addressOfRemote((await originUrl(opts.home)) ?? '')
      const pulls = address?.startsWith('github.com/') ? `https://${address}/pull/` : undefined
      return out.split('\n').filter(line => line !== '').map(line => {
        const [hash = '', title = ''] = line.split('\x1f')
        const number = PULL.exec(title)?.[1]
        return { hash, title, ...(number !== undefined && pulls !== undefined ? { pr: { number: Number(number), url: `${pulls}${number}` } } : {}) }
      })
    },
    update(how = {}) {
      job ??= run(how.auto === true).finally(() => {
        job = undefined
      })
      return job
    },
  }
}

/**
 * Install and build `commit` in `folder`, a worktree of the repository made afresh: a folder an
 * earlier build left half-made goes first. One that fails goes too, its log kept beside it.
 */
async function build(home: string, folder: string, commit: string, logFile: string, commands: CheckoutUpdaterOptions['commands'] & {}, exec: Exec): Promise<void> {
  await dropFolder(home, folder)
  await mkdir(dirname(folder), { recursive: true })
  await writeFile(logFile, '')
  try {
    await git(home, ['worktree', 'add', '--force', '--detach', folder, commit])
    for (const [command, args] of commands) await exec(command, [...args], folder, logFile)
    await writeFile(join(folder, BUILT_MARK), `${new Date().toISOString()}\n`)
  } catch (err) {
    await dropFolder(home, folder)
    throw new Error(`The build of ${short(commit)} failed: ${errorMessage(err)}`)
  }
}

/** Every build in `builds` but the ones of `keep`, with its log. */
async function dropBuilds(home: string, builds: string, keep: readonly string[]): Promise<void> {
  for (const entry of await readdir(builds).catch(() => [])) {
    const commit = entry.replace(/\.log$/, '')
    if (keep.includes(commit) || !/^[0-9a-f]{40,64}$/.test(commit)) continue
    if (entry.endsWith('.log')) await rm(join(builds, entry), { force: true })
    else await dropFolder(home, join(builds, entry))
  }
}

/** A build's folder gone, and the repository's note of it as a worktree with it. */
async function dropFolder(home: string, folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true })
  await git(home, ['worktree', 'prune']).catch(() => {})
}

/** A command run with its output appended to `log`: rejected with its exit when it fails, or when it outlasts {@link COMMAND_MS}. */
const execLogged: Exec = (command, args, cwd, log) =>
  new Promise((resolve, reject) => {
    const fd = openSync(log, 'a')
    const child = spawn(command, args, { cwd, stdio: ['ignore', fd, fd], timeout: COMMAND_MS, env: process.env })
    closeSync(fd)
    const said = `\`${[command, ...args].join(' ')}\``
    child.once('error', err => reject(new Error(`${said} could not run: ${err.message}`)))
    child.once('exit', (code, signal) => (code === 0 ? resolve() : reject(new Error(`${said} ${signal ? `was ended by ${signal}` : `exited with code ${code}`}`))))
  })

/** The last lines of a build's log. */
async function logTail(file: string): Promise<string | undefined> {
  const text = await readFile(file, 'utf8').catch(() => '')
  const tail = text.trimEnd().split('\n').slice(-LOG_LINES).join('\n')
  return tail || undefined
}

/** A commit as a person reads it. */
export function short(commit: string): string {
  return commit.slice(0, 9)
}
