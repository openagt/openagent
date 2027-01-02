import { execFile } from 'node:child_process'
import type { AgentProvider } from '@openagt/agent-driver'
import type { PackagePlugins } from '@openagt/plugins'
import { agentProviders } from '../agents.js'
import { agentModels } from '../models.js'

// The version of each agent provider on this computer, and whether it is behind its newest: the
// version its program says, against the one npm's `latest` names for its package (`AgentProvider.program`). Each agent
// updates itself by its own `update` command, which takes the way it was installed (its own
// installer, npm, a package manager), so nothing here guesses that.

/** How long a reading is kept: a new version comes out every few days, and each reading asks npm. */
export const KEEP_MS = 12 * 60 * 60_000

/** How long a reading npm did not answer in full is kept: what it left unsaid is asked again sooner. */
export const RETRY_MS = 10 * 60_000

/** How long an agent's `update` may take: it downloads the new version. */
const UPDATE_TIMEOUT_MS = 5 * 60_000

/** An agent provider on this computer: the version it has, and whether a newer one is out. */
export interface AgentUpdate {
  /** The agent, by its id. */
  agent: string
  /** Its name for a person: `Claude Code`. */
  label: string
  installed: string
  /** The newest version; none when npm did not say. */
  latest?: string
  /** A newer version than the one installed is out. */
  behind: boolean
  /** The command it updates itself with, for a person to run in a terminal where the press could not. */
  command: string
  /** Its update is running now, pressed in any tab or on any computer: each says "Updating…". */
  updating?: true
}

/** What an update did: the version now on this computer, or what the agent said when it failed. */
export type AgentUpdateResult = { ok: true; version: string } | { ok: false; error: string }

/** How a program is run: its output, or the error with what it printed. */
export type RunProgram = (bin: string, args: string[], timeoutMs: number) => Promise<string>

export interface AgentUpdatesOptions {
  /** The agent providers; an agent updated is asked for its models again, since a new version can offer others. */
  agents: () => Promise<readonly AgentProvider[]>
  run?: RunProgram
  /** The version npm's `latest` names for `pkg`. */
  latest?: (pkg: string) => Promise<string>
  now?: () => number
}

export interface AgentUpdates {
  /** Every agent on this computer, behind or not; one whose program is not here, or says no version, is left out. */
  read(): Promise<AgentUpdate[]>
  update(agent: string): Promise<AgentUpdateResult>
}

/** The first version number in what a program said: `2.1.314 (Claude Code)`, `codex-cli 0.166.0`. */
export function versionIn(said: string): string | undefined {
  return /\d+\.\d+\.\d+/.exec(said)?.[0]
}

/** Whether version `a` is newer than `b`, part by part. */
export function newer(a: string, b: string): boolean {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}

const runProgram: RunProgram = (bin, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { said: `${stdout}\n${stderr}`.trim() }))
      else resolve(`${stdout}\n${stderr}`.trim())
    })
    // Nobody types into it: a program that would ask goes on with its default, or says why not.
    child.stdin?.end()
  })

const npmLatest = async (pkg: string): Promise<string> => {
  const answer = await fetch(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`, { signal: AbortSignal.timeout(15_000) })
  if (!answer.ok) throw new Error(`npm answered ${answer.status}`)
  const version = ((await answer.json()) as { version?: unknown }).version
  if (typeof version !== 'string') throw new Error('npm named no version')
  return version
}

/** The last line of what a program printed. */
const lastLine = (said: string): string | undefined => said.split('\n').map(l => l.trim()).filter(Boolean).pop()

/** Why an update failed: the last line it printed, but for one stopped for taking too long, whose last line is only how far it got. */
function whyFailed(err: unknown): string {
  const { said, killed, code } = err as { said?: unknown; killed?: unknown; code?: unknown }
  if (killed === true && code == null) return 'The update took too long and was stopped.'
  return (typeof said === 'string' ? lastLine(said) : undefined) ?? (err instanceof Error ? err.message : String(err))
}

export function agentUpdates(opts: AgentUpdatesOptions): AgentUpdates {
  const { agents } = opts
  const run = opts.run ?? runProgram
  const latest = opts.latest ?? npmLatest
  const now = opts.now ?? Date.now
  let kept: { until: number; reading: Promise<AgentUpdate[]> } | undefined
  const updating = new Set<string>()

  const readOne = async (agent: AgentProvider): Promise<AgentUpdate | undefined> => {
    if (!agent.program) return undefined
    const { bin, npm } = agent.program
    const [installed, newest] = await Promise.all([run(bin, ['--version'], 15_000).then(versionIn, () => undefined), latest(npm).then(versionIn, () => undefined)])
    if (installed === undefined) return undefined
    return { agent: agent.id, label: agent.label, installed, ...(newest !== undefined ? { latest: newest } : {}), behind: newest !== undefined && newer(newest, installed), command: `${bin} update` }
  }

  const readAll = (): { until: number; reading: Promise<AgentUpdate[]> } => {
    const made = {
      until: now() + KEEP_MS,
      reading: agents()
        .then(all => Promise.all(all.map(readOne)))
        .then(found => {
          const here = found.filter(update => update !== undefined)
          if (here.some(update => update.latest === undefined)) made.until = now() + RETRY_MS
          return here
        }),
    }
    return made
  }

  return {
    read() {
      if (!kept || now() >= kept.until) kept = readAll()
      return kept.reading.then(found => found.map(update => (updating.has(update.agent) ? { ...update, updating: true as const } : update)))
    },
    async update(id) {
      const agent = (await agents()).find(one => one.id === id)
      if (!agent?.program) return { ok: false, error: 'unknown agent provider' }
      const { bin } = agent.program
      updating.add(id)
      const shown = kept?.reading
      let said: string
      try {
        said = await run(bin, ['update'], UPDATE_TIMEOUT_MS)
      } catch (err) {
        return { ok: false, error: whyFailed(err) }
      } finally {
        updating.delete(id)
        kept = undefined
      }
      await agentModels(agent, { fresh: true }).catch(() => undefined)
      const version = await run(bin, ['--version'], 15_000).then(versionIn, () => undefined)
      if (version === undefined) return { ok: false, error: `The update ran, but \`${bin} --version\` gave no version.` }
      // It can end well and update nothing: installed by a package manager, it only names the command to run instead.
      const was = (await shown)?.find(one => one.agent === id)
      if (was?.behind && was.installed === version) return { ok: false, error: lastLine(said) ?? 'The update ran, but the version did not change.' }
      return { ok: true, version }
    },
  }
}

/** This computer's updates, by the plugins whose agent providers they are of. */
const here = new WeakMap<PackagePlugins, AgentUpdates>()

/** The updates of the agent providers of `plugins` on this computer, made at their first read and kept for the process's life. */
export function updatesHere(plugins: PackagePlugins): AgentUpdates {
  let updates = here.get(plugins)
  if (!updates) here.set(plugins, (updates = agentUpdates({ agents: () => agentProviders(plugins) })))
  return updates
}
