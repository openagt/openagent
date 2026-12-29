// RPC (#2394). A module's server part (its package's `./server` entry) exports functions,
// each wrapped as `read(fn)` or `act(fn)`, and `ui` serves each one at `/_rpc/<module>/<name>`.
// Its UI part calls them through a client typed with `typeof import('./server')` ({@link RpcClient},
// {@link ComputerRpcClient}), so renaming a function on one side is a type error on the other.
// Whether a function only reads is its own word: after one that changes something, the project's
// data is taken in from origin again, and what was read of it is read anew.
import type { Plugins, ProjectRef, Settings } from '@openagt/plugins'
import type { ProjectsLifecycle } from '@openagt/projects'
import type { TeamCaller } from '@openagt/team'

/** Run the command of a package the module's own builds on, as an agent runs it, and read the JSON it prints. */
export { runPackageCommand, type PackageCommandResult } from './package-command.js'

/** Open a folder of this computer in the file manager, or in the caller's editor: one the function found itself, never one a page names. */
export { openFolder, type OpenResult, type OpenTarget } from './dashboard/open-in-app.js'

/**
 * What every function is handed: the settings, read and saved through the store, the registered
 * projects, the modules on, and the app's word to the modules. What a package keeps, such as this
 * computer's sessions, a function asks of that package, with this (`projectSessions(host)`).
 */
export interface RpcComputerHost {
  readonly settings: Settings
  /** The projects of this computer's registry, in its order. */
  projects(): Promise<ProjectRef[]>
  /** The modules on, for a package to call the functions they give it. */
  readonly plugins: Plugins
  /** Tell the modules the list of projects changed: what the module that keeps the list does. */
  readonly lifecycle: ProjectsLifecycle
  /** Who called, on a machine shared by a team (Team mode): what is theirs, and shared with them, is what they see and change. None on a machine of one person. */
  readonly caller?: TeamCaller
}

/** What a function called in a project is handed: also the project. */
export interface RpcHost extends RpcComputerHost {
  /** The project's folder: an absolute path. */
  root: string
  /**
   * The project the call is in, as a module is given it: what a setting kept per project is read
   * and saved for. None for a session with no project, whose folder is no project's.
   */
  project(): Promise<ProjectRef | undefined>
}

/** Whether a function only reads, or changes something. */
export type RpcKind = 'read' | 'act'

/**
 * One function of a module's server part: called with a JSON object, bounded in size
 * ({@link RpcOptions.maxInput}), its answer JSON. Called in one project (`RpcHost`), the input's
 * `agentId`, when it has one, names the run the call is about. One of a module of the computer's may
 * be called in none too, and is then handed only what every function is (`RpcComputerHost`).
 */
export interface RpcFunction<I extends object = object, O = unknown, H extends RpcComputerHost = RpcHost> extends RpcOptions {
  (host: H, input: I): Promise<O>
  /** Whether it only reads ({@link read}) or changes something ({@link act}). */
  readonly rpc: RpcKind
}

/** What a function says of itself beside whether it reads or acts. */
export interface RpcOptions {
  /**
   * The most its input may be, as JSON, in characters: for one that takes a payload whole (an
   * image's bytes, in base64). Without it, the bound every call has, which fits what a page asks with.
   */
  readonly maxInput?: number
}

function wrapped<I extends object, O, H extends RpcComputerHost>(rpc: RpcKind, fn: (host: H, input: I) => Promise<O>, options: RpcOptions): RpcFunction<I, O, H> {
  return Object.assign((host: H, input: I) => fn(host, input), { ...options, rpc })
}

/** A function that only reads. */
export function read<I extends object, O, H extends RpcComputerHost = RpcHost>(fn: (host: H, input: I) => Promise<O>, options: RpcOptions = {}): RpcFunction<I, O, H> {
  return wrapped('read', fn, options)
}

/** A function that changes something: what was read of the project's data is read anew after it. */
export function act<I extends object, O, H extends RpcComputerHost = RpcHost>(fn: (host: H, input: I) => Promise<O>, options: RpcOptions = {}): RpcFunction<I, O, H> {
  return wrapped('act', fn, options)
}

/** Whether `value` is a function wrapped by {@link read} or {@link act}, and which: undefined for anything else. */
export function rpcKind(value: unknown): RpcKind | undefined {
  if (typeof value !== 'function') return undefined
  const kind = (value as { rpc?: unknown }).rpc
  return kind === 'read' || kind === 'act' ? kind : undefined
}

/** Where one room of live state is kept between uses: what a module answers for a room it has ({@link live}). */
export interface LiveRoom {
  /** The file the room's state is kept in: an absolute path, in the module's own data. */
  file: string
}

/**
 * A module's word on its live rooms (`/_live`): the state every page open on the same thing shares
 * as it changes, and who else is there, with their cursors. Called with the room a page asks to join,
 * by its name (a design's folder); answers where the room is kept, or none for a name that is no
 * room of the module's, and the page is turned away. Never called as a page's function.
 */
export interface LiveFunction {
  (host: RpcHost, input: { room: string }): Promise<LiveRoom | undefined>
  readonly live: true
}

/** A module's word on its live rooms ({@link LiveFunction}). */
export function live(fn: (host: RpcHost, input: { room: string }) => Promise<LiveRoom | undefined>): LiveFunction {
  return Object.assign((host: RpcHost, input: { room: string }) => fn(host, input), { live: true as const })
}

/** Whether `value` is a module's word on its live rooms ({@link live}). */
export function isLive(value: unknown): value is LiveFunction {
  return typeof value === 'function' && (value as { live?: unknown }).live === true
}

/**
 * The client a module's UI part calls its server part through in a project, typed by the server file
 * itself (`RpcClient<typeof import('../src/server.js')>`): each of its functions by its name, called
 * in one project with its input, answering what it answers. Anything else the file exports is none.
 */
export type RpcClient<Server> = {
  readonly [K in keyof Server as Server[K] extends RpcFunction<never, unknown> ? K : never]: Server[K] extends RpcFunction<infer I extends object, infer O> ? (projectId: string, input: I) => Promise<Awaited<O>> : never
}

/**
 * The same for a module of the computer's, its functions called in no project: each with its
 * input alone. A function that needs a project (`RpcHost`) is none of it.
 */
export type ComputerRpcClient<Server> = {
  readonly [K in keyof Server as Server[K] extends RpcFunction<never, unknown, RpcComputerHost> ? K : never]: Server[K] extends RpcFunction<infer I extends object, infer O, RpcComputerHost> ? (input: I) => Promise<Awaited<O>> : never
}
