import { pathToFileURL } from 'node:url'
import { callerPerson, currentCaller } from '../team/caller.js'
import { isRunId } from '@openagt/sessions'
import { pullRequestsRead } from './pr-states.js'
import type { Plugins, PackagePlugins, ProjectRef } from '@openagt/plugins'
import { byField, type LocalSessions, type RunFacts, type RunQuestion, type RunSummary, type RunsWanted, type By } from '@openagt/sessions'
import { type InboxLine } from '@openagt/agent-driver'
import { isLive, rpcKind, type LiveRoom, type RpcComputerHost, type RpcFunction, type RpcHost, type RpcKind } from '../rpc.js'
import { somethingChanged } from './kept-reads.js'
import type { App } from '../app.js'

// The daemon's side of a module's server part (`@openagt/ui/rpc`): the host a function is given
// (the settings, the registered projects, the modules on and the app's word to the modules; for a
// project's module, the project's folder and the project, its runs, the questions they wait on, a line
// said to one, what a press did written down on one's record and in its log, and how pull requests
// stand as the module read them) and the one way a function is called. What a run is, and where its work is, is its sessions' to say; what a module makes of it is its own.

/** What {@link computerHost} reads through. */
export interface ComputerHostDeps {
  /** The registered projects, as a module is given them. */
  projects: () => Promise<ProjectRef[]>
  /** This computer's sessions. */
  sessions: LocalSessions
}

/** What {@link serverHost} reads and says through. */
export interface ServerHostDeps extends ComputerHostDeps {
  /** The project the call is in, as a module is given it; none for a session with no project. */
  project: () => Promise<ProjectRef | undefined>
  /** The project's runs, or the ones wanted, newest first; throws where they cannot be listed. */
  runs: (wanted?: RunsWanted) => Promise<RunSummary[]>
  /** The questions a run of the project still waits on, as its events say. */
  questions: (agentId: string) => Promise<RunQuestion[]>
  /** Say one line to a run of the project; throws why it is not said. */
  say: (agentId: string, line: InboxLine) => Promise<void>
  /** Write down on a run's record what a module's press did, in its slice of the run's facts; throws why it is not written. */
  record: (agentId: string, facts: RunFacts) => Promise<void>
  /** Write in a run's log what a module's press did to it, and by whom; never throws. */
  note: (agentId: string, act: { act: string; by?: By }) => Promise<void>
}

/** What every function's host is made of: the distribution's modules and settings, and what tells the modules that the list of projects changed. */
export type AppOfHost = Pick<App, 'lifecycle'> & { plugins: PackagePlugins & Pick<Plugins, 'settings'> }

/**
 * The host a function of a module of the computer's is given, called in no project. A project
 * taken off the list is told to every module through `app`.
 */
export function computerHost(app: AppOfHost, deps: ComputerHostDeps): RpcComputerHost {
  return {
    settings: app.plugins.settings,
    projects: deps.projects,
    sessions: deps.sessions,
    plugins: app.plugins,
    // Who the call is for, on a machine shared by a team (team/caller.ts).
    ...(currentCaller() ? { caller: currentCaller()! } : {}),
    lifecycle: {
      added: project => app.lifecycle.added(project),
      refusal: project => app.lifecycle.refusal(project),
      removed: (project, removal) => app.lifecycle.removed(project, removal),
    },
  }
}

/** The host a function called in the project at `root` is given. A string that is no run's id is never asked about, nor said anything. */
export function serverHost(root: string, app: AppOfHost, deps: ServerHostDeps): RpcHost {
  return {
    ...computerHost(app, deps),
    root,
    project: deps.project,
    async runs(wanted: RunsWanted = {}): Promise<RunSummary[]> {
      if (wanted.ids === undefined) return deps.runs(wanted)
      const ids = wanted.ids.filter(id => typeof id === 'string' && isRunId(id))
      return ids.length > 0 ? deps.runs({ ...wanted, ids }) : []
    },
    async questions(agentId: string): Promise<RunQuestion[]> {
      if (typeof agentId !== 'string' || !isRunId(agentId)) return []
      return deps.questions(agentId)
    },
    async say(agentId: string, line: InboxLine): Promise<void> {
      if (typeof agentId !== 'string' || !isRunId(agentId)) throw new Error('unknown session')
      return deps.say(agentId, line)
    },
    async record(agentId: string, facts: RunFacts): Promise<void> {
      if (typeof agentId !== 'string' || !isRunId(agentId)) throw new Error('unknown session')
      if (typeof facts !== 'object' || facts === null || Array.isArray(facts)) throw new Error('facts are written as one slice per module')
      return deps.record(agentId, facts)
    },
    // Who pressed is the call's caller, never the module's to say.
    async note(agentId: string, act: string): Promise<void> {
      if (typeof agentId !== 'string' || !isRunId(agentId) || typeof act !== 'string' || act.trim() === '') return
      await deps.note(agentId, { act, ...byField(callerPerson()) })
    },
    pullRequestsRead: prs => pullRequestsRead(Array.isArray(prs) ? prs : []),
  }
}

/** One function of a server part, as the daemon calls it: with the host of the call it is, a project's or the computer's. */
type ServerFunction = RpcFunction<object, unknown, RpcComputerHost>

/** What each server part exports, imported once per daemon, by its file. */
const imported = new Map<string, Promise<Record<string, unknown> | undefined>>()

function exportsOf(file: string): Promise<Record<string, unknown> | undefined> {
  let loading = imported.get(file)
  if (!loading) {
    loading = import(pathToFileURL(file).href).then(
      (module: Record<string, unknown>) => module,
      () => undefined,
    )
    imported.set(file, loading)
  }
  return loading
}

/** The functions of the server part at `file`, by name: every export it wraps as a read or an act. */
async function load(file: string): Promise<Map<string, ServerFunction> | undefined> {
  const module = await exportsOf(file)
  return module && new Map(Object.entries(module).flatMap(([name, value]) => (rpcKind(value) ? [[name, value as ServerFunction]] : [])))
}

/**
 * Where room `room` of the server part at `file` is kept, as its live function `name` answers
 * (`@openagt/ui/rpc`'s `live`): none for a part that does not load, a name that is no live
 * function of it, a room it does not have, or one it fails on.
 */
export async function liveRoomOf(file: string, name: string, host: RpcHost, room: string): Promise<LiveRoom | undefined> {
  const fn = (await exportsOf(file))?.[name]
  if (!isLive(fn)) return undefined
  const found = await fn(host, { room }).catch(() => undefined)
  return found && typeof found.file === 'string' ? { file: found.file } : undefined
}

/** The names of the functions of the server part at `file` that only read ({@link read}): none for a part that does not load. */
export async function readsOf(file: string): Promise<string[]> {
  const functions = await load(file)
  return functions ? [...functions].flatMap(([name, fn]) => (fn.rpc === 'read' ? [name] : [])) : []
}

/** How large the input of one call may be, as JSON: what a page asks with, never a payload, unless its function takes one (`maxInput`). */
export const MAX_CALL_INPUT = 16 * 1024
/**
 * How long one call may take before it answers an error instead. One that changes something has
 * longer: a Stop waits half a minute for a session that is just starting, and a Delete removes a
 * whole checkout.
 */
export const CALL_TIMEOUT_MS: Readonly<Record<RpcKind, number>> = { read: 20_000, act: 60_000 }

/** What a call answered: its JSON, or why there is none. */
export type ModuleCallResult = { ok: true; output: unknown } | { ok: false; error: string }

/**
 * Call function `name` of the server part at `file` with `host` and `input`. Refused: a part that
 * did not load, a function it does not have, an input that is not an object or is larger than the
 * function takes (its `maxInput`, else {@link MAX_CALL_INPUT}). A
 * function that throws or runs past `timeoutMs` ({@link CALL_TIMEOUT_MS}) answers an error; nothing a
 * function does stops the daemon. `changed` is told once one that changes something is done.
 */
export async function callModuleFunction(file: string, name: string, host: RpcComputerHost, input: unknown, { timeoutMs, changed }: { timeoutMs?: number; changed?: () => void } = {}): Promise<ModuleCallResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'a call takes an object' }
  const functions = await load(file)
  if (!functions) return { ok: false, error: 'the module’s server part did not load' }
  const fn = functions.get(name)
  if (!fn) return { ok: false, error: `the module has no function ${name}` }
  if (JSON.stringify(input).length > (fn.maxInput ?? MAX_CALL_INPUT)) return { ok: false, error: 'the call input is too large' }
  // One that changes something: no answer read before it stands in for a fresh one (kept-reads.ts), while it works nor after.
  const changes = fn.rpc !== 'read'
  if (changes) somethingChanged()
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<ModuleCallResult>(resolve => {
    timer = setTimeout(() => resolve({ ok: false, error: `the call ${name} took too long` }), timeoutMs ?? CALL_TIMEOUT_MS[fn.rpc])
  })
  try {
    return await Promise.race([
      fn(host, input).then(
        (output): ModuleCallResult => ({ ok: true, output: output ?? null }),
        (error: unknown): ModuleCallResult => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
      ),
      timeout,
    ])
  } finally {
    clearTimeout(timer)
    if (changes) {
      somethingChanged()
      changed?.()
    }
  }
}
