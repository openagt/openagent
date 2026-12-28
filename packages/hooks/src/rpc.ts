// RPC (#2394), a utility and not a hook: nothing is ordered, and there are never two
// implementations. A module's server part (its package's `./server` entry) exports functions,
// each wrapped as `read(fn)` or `act(fn)`, and `ui` serves each one at `/_rpc/<module>/<name>`.
// Its UI part calls them through a client typed with `typeof import('./server')` ({@link RpcClient},
// {@link ComputerRpcClient}), so renaming a function on one side is a type error on the other.
// Whether a function only reads is its own word: after one that changes something, the project's
// data is taken in from origin again, and what was read of it is read anew.
import type { GitAccess, GitAccounts } from './account.js'
import type { InboxLine } from './agent.js'
import type { ProjectsLifecycle } from './app.js'
import type { ProjectRef } from './project.js'
import type { PullRequestRead, RunFacts, RunQuestion, RunSummary, RunsWanted } from './run.js'
import type { Settings } from './settings.js'
import type { TeamCaller } from './team.js'

/** Where a pull request stands on the git host: still being asked, or answered (with its merge commit when merged, and the last commit of the branch it merged, when the git host says it). */
export type MergeLookup = { pending: true } | { pending: false; commit?: string; head?: string }

/**
 * What every function is handed: the settings, read and saved through the store, the registered
 * projects, OpenAgent's accounts at the git hosts, and the app's word to the modules.
 */
export interface RpcComputerHost {
  readonly settings: Settings
  /** The projects of this computer's registry, in its order. */
  projects(): Promise<ProjectRef[]>
  readonly accounts: GitAccounts
  /** How git reaches `remote`, an https address, as one of the modules' accounts (`account.access`); none when no module has one for it. */
  gitAccess(remote: string): Promise<GitAccess | undefined>
  /** Tell the modules the list of projects changed: what the module that keeps the list does. */
  readonly lifecycle: ProjectsLifecycle
  /** Who called, on a machine shared by a team (Team mode): what is theirs, and shared with them, is what they see and change. None on a machine of one person. */
  readonly caller?: TeamCaller
}

/** What a function of a project's module is handed: also the project it is called in, and where its runs have their work. */
export interface RpcHost extends RpcComputerHost {
  /** The project's folder: an absolute path. */
  root: string
  /**
   * The project the call is in, as a hook is given it: what a setting kept per project is read
   * and saved for. None for a session with no project, whose folder is no project's.
   */
  project(): Promise<ProjectRef | undefined>
  /**
   * The project's runs, newest first, as every host the modules give there lists them (`run.host`):
   * a working run as it stands now. With `wanted`, only those: one run by its id is read alone. A
   * host that cannot list them throws, so "no runs" is never a guess.
   */
  runs(wanted?: RunsWanted): Promise<RunSummary[]>
  /** The commit pull request `number` of `branch` merged as, as the module answering for the project's git host says (`account.access`): not merged, as far as anyone can tell, where none does. */
  mergeCommit(branch: string, number: number): Promise<MergeLookup>
  /** The questions one run of the project still waits on, in the order asked: none for a run waiting on none, or an id that names no run. */
  questions(agentId: string): Promise<RunQuestion[]>
  /**
   * Say one line to a run of the project, through its host (`RunHost.steer`): a working run takes
   * it between two of its agent's steps, an ended one goes on with it. Throws, in words for the
   * person, where it cannot be said: a run another computer started, say.
   */
  say(agentId: string, line: InboxLine): Promise<void>
  /**
   * Write in a run's log what a press of the module's did to it, in words that go before "by" and
   * who (`Pushed`, `Merged into main`): the person who pressed it is the call's caller. Never
   * throws: a press that did what it did is not undone by a log that could not say so.
   */
  note(agentId: string, act: string): Promise<void>
  /**
   * Write down on a run's record what the module found out about it once the run had ended, in the
   * module's own slice of its facts (`RunFacts`): what a press did that every surface reads off the
   * record, such as the pull request it opened, or the commit a branch landed as once it is gone.
   * Throws, in words for the person, where the record cannot be written.
   */
  record(agentId: string, facts: RunFacts): Promise<void>
  /** Say how pull requests stand, as the module just read them at its git host: the lists of runs mark each run's requests by it. */
  pullRequestsRead(prs: readonly PullRequestRead[]): void
  /**
   * The modules on in the project, in the distribution's order, each with what it gives the
   * project's runs; for a session with no project, the ones every project has.
   * With `every`, every module of the distribution, the plugins that are off too: what a profile,
   * made for any project, can leave out.
   */
  modulesOn(opts?: { every?: boolean }): Promise<ModuleOn[]>
}

/** A module on in a project, and what it gives the project's runs. */
export interface ModuleOn {
  /** The module, by its name. */
  name: string
  /** Its name as a person reads it. */
  label: string
  /** It is a plugin: a run can go without it (`RunOptions.plugins`). */
  plugin: boolean
  /** The skills it gives the runs, by name. */
  skills: string[]
  /** It does something in the runs beside giving them skills: it gives `@openagt/sessions` functions. */
  inRuns: boolean
}

/** Whether a function only reads, or changes something. */
export type RpcKind = 'read' | 'act'

/**
 * One function of a module's server part: called with a JSON object, bounded in size
 * ({@link RpcOptions.maxInput}), its answer JSON. A project's module's is called in one project
 * (`RpcHost`); the input's `agentId`, when it has one, names the run the call is about. A module of
 * the computer's is called in none, and handed only what every function is (`RpcComputerHost`).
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
 * The client a project's module's UI part calls its server part through, typed by the server file
 * itself (`RpcClient<typeof import('../src/server.js')>`): each of its functions by its name, called
 * in one project with its input, answering what it answers. Anything else the file exports is none.
 */
export type RpcClient<Server> = {
  readonly [K in keyof Server as Server[K] extends RpcFunction<never, unknown> ? K : never]: Server[K] extends RpcFunction<infer I extends object, infer O> ? (projectId: string, input: I) => Promise<Awaited<O>> : never
}

/**
 * The same for a module of the computer's, whose functions are called in no project: each with its
 * input alone. A function that needs a project (`RpcHost`) is none of it.
 */
export type ComputerRpcClient<Server> = {
  readonly [K in keyof Server as Server[K] extends RpcFunction<never, unknown, RpcComputerHost> ? K : never]: Server[K] extends RpcFunction<infer I extends object, infer O, RpcComputerHost> ? (input: I) => Promise<Awaited<O>> : never
}
