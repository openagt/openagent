import { pathToFileURL } from 'node:url'
import { currentCaller } from '../team/caller.js'
import type { Plugins, ProjectRef } from '@openagt/plugins'
import { isLive, rpcKind, type LiveRoom, type RpcComputerHost, type RpcFunction, type RpcHost, type RpcKind } from '../rpc.js'
import { somethingChanged } from './kept-reads.js'
import type { App } from '../app.js'

// OpenAgent's side of a module's server part (`@openagt/ui/rpc`): the host a function is given
// (the settings, the registered projects, the modules on and the app's word to the modules; for a
// project's module, the project's folder and the project) and the one way a function is called.

/** What {@link computerHost} reads through. */
export interface ComputerHostDeps {
  /** The registered projects, as a module is given them. */
  projects: () => Promise<ProjectRef[]>
}

/** What {@link serverHost} reads through. */
export interface ServerHostDeps extends ComputerHostDeps {
  /** The project the call is in, as a module is given it; none for a session with no project. */
  project: () => Promise<ProjectRef | undefined>
}

/** What every function's host is made of: the distribution's modules and settings, and what tells the modules that the list of projects changed. */
export type AppOfHost = Pick<App, 'lifecycle' | 'plugins'>

/**
 * The host a function of a module of the computer's is given, called in no project. A project
 * taken off the list is told to every module through `app`.
 */
export function computerHost(app: AppOfHost, deps: ComputerHostDeps): RpcComputerHost {
  return {
    settings: app.plugins.settings,
    projects: deps.projects,
    plugins: app.plugins,
    // Who the call is for, on a computer shared by a team (team/caller.ts).
    ...(currentCaller() ? { caller: currentCaller()! } : {}),
    lifecycle: {
      added: project => app.lifecycle.added(project),
      refusal: project => app.lifecycle.refusal(project),
      removed: (project, removal) => app.lifecycle.removed(project, removal),
    },
  }
}

/** The host a function called in the project at `root` is given. */
export function serverHost(root: string, app: AppOfHost, deps: ServerHostDeps): RpcHost {
  return {
    ...computerHost(app, deps),
    root,
    project: deps.project,
  }
}

/** One function of a server part, as OpenAgent calls it: with the host of the call it is, a project's or the computer's. */
type ServerFunction = RpcFunction<object, unknown, RpcComputerHost>

/** What each server part exports, imported once per OpenAgent process, by its file. */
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
 * function does stops OpenAgent. `changed` is told once one that changes something is done.
 */
export async function callModuleFunction(file: string, name: string, host: RpcComputerHost, input: unknown, { timeoutMs, changed }: { timeoutMs?: number; changed?: () => void } = {}): Promise<ModuleCallResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'a call takes an object' }
  const functions = await load(file)
  if (!functions) return { ok: false, error: 'This part of OpenAgent did not load. Restart OpenAgent to try again.' }
  const fn = functions.get(name)
  if (!fn) return { ok: false, error: `the module has no function ${name}` }
  if (JSON.stringify(input).length > (fn.maxInput ?? MAX_CALL_INPUT)) return { ok: false, error: 'this is too large to send' }
  // One that changes something: no answer read before it stands in for a fresh one (kept-reads.ts), while it works nor after.
  const changes = fn.rpc !== 'read'
  if (changes) somethingChanged()
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<ModuleCallResult>(resolve => {
    timer = setTimeout(() => resolve({ ok: false, error: changes ? 'It may still be under way: OpenAgent’s answer took too long' : 'OpenAgent’s answer took too long' }), timeoutMs ?? CALL_TIMEOUT_MS[fn.rpc])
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
