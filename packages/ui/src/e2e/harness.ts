// The world behind the backend E2E story tests (see README.md): the daemon's business logic wired
// exactly as `runDaemon` wires it, against throwaway state, on the scripted host (`fake-runs.ts`),
// so a Start goes the whole production way (the RPC, the sessions, a detached run writing the files
// the dashboard reads) offline.
import { mkdtempSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV } from '@openagt/hooks'
import type { RunEvent } from '@openagt/sessions'
import { setDashboardContext } from '../dashboard-rpc/context.js'
import { createProjectRuntime, type ProjectRuntime } from '../daemon-runtime.js'
import { projectId } from '../project-id.js'
import { registryPreferencesStore } from '../registry.js'
import type { AgentMeta, AgentStatus } from '../store/index.js'
import { findRun, sessionsHere } from '@openagt/sessions'
import type { Done, LogWindow, SessionStart, SessionStarted } from '@openagt/sessions/server'
import { worktreePath } from '@openagt/git-branches'
import { FIXTURE_PLUGINS, makeFixtureRepo } from './fixture.js'
import { scriptedSessions, STARTS_FILE_ENV, type HostCall } from './fake-runs.js'
import { callModule } from '../dashboard-rpc/module-calls.js'
import { sendSwitchPlugin } from '../dashboard-rpc/plugins.js'
import { onRun } from '../dashboard-rpc/reads.js'

export { git } from './fixture.js'

// Re-home the process-global config home FIRST: the registry, preferences, and daemon state all
// resolve through $XDG_CONFIG_HOME at call time, and scripts/test-node.mjs gives the whole suite ONE
// shared throwaway home — so without this, story files running as sibling processes would see
// each other's registered projects in every cross-project rollup (onProjects, onOverview).
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'openagent-e2e-config-'))

/** One registered project inside a {@link StoryWorld}: a real git repo the stories act on. */
export interface StoryProject {
  /** The registry id every dashboard RPC keys by. */
  id: string
  /** The repo's checkout path on disk. */
  cwd: string
}

/** A live tail of one agent's event log: the same source the session's page follows. */
export interface AgentTail {
  /** Every event seen so far, in arrival order. Poll with {@link waitFor}. */
  events: RunEvent[]
  stop(): void
}

/**
 * Everything one story test stands up: the daemon runtime on a temp home, the dashboard context
 * the daemon would wire, and factories for registered projects. `close()` is the
 * whole teardown — it stops the runs still working, then removes the state.
 */
export interface StoryWorld {
  /** The daemon's home workspace (a plain temp dir, not a registered project). */
  home: string
  runtime: ProjectRuntime
  /**
   * Bind one dashboard RPC to this world's context. The real mount wires the context once, at
   * start-up; a story stands several worlds up in one process, so re-providing before every call
   * is what keeps each story's calls addressing its own world rather than the last one's.
   */
  rpc<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R
  /**
   * Call function `name` of sessions' own server part, as the pages of sessions do: `start`,
   * `message`, `stop`, `remove`. What it answers, or why the call was refused.
   */
  sessions<T = Done>(projectId: string, name: string, input?: object): Promise<T | { ok: false; error: string }>
  /** What every start and resume of this world was handed, oldest first. */
  hostCalls(): Promise<HostCall[]>
  /**
   * Create a real git repo (initial commit included) and add it through the same function of the
   * projects module (`addProject`) the dashboard's Add-project dialog calls.
   */
  addProject(files?: Record<string, string>): Promise<StoryProject>
  /** Start an agent through the same function the launcher calls (sessions' `start`), on a branch of its own unless `picks` say it works in the project's folder; returns the agent id. */
  startAgent(project: StoryProject, prompt: string, picks?: Omit<SessionStart, 'prompt'>): Promise<string>
  /** Poll `onRun` until the agent reports one of `until`, failing after `timeoutMs`. */
  waitAgent(project: StoryProject, agentId: string, until: AgentStatus | AgentStatus[], timeoutMs?: number): Promise<AgentMeta>
  /**
   * Wait until the run's tool has reclaimed the run's checkout. A run's card says `done` before
   * its tool records it and reclaims the checkout, and acting on the run in that window races
   * the tool's own git commits. The stories that act on a finished run wait here first, which is
   * also the honest reading of "finished".
   */
  waitRetired(project: StoryProject, agentId: string, timeoutMs?: number): Promise<void>
  /**
   * Wait until the run's tool has recorded the run. A run's card says how it
   * ended a moment before its record lands there, and for a run that keeps its checkout (one
   * waiting on a question) that moment is the only window in which neither copy is readable — so
   * a story that acts on such a run waits here rather than on the card alone.
   */
  waitRecorded(project: StoryProject, agentId: string, timeoutMs?: number): Promise<void>
  /** Follow an agent's event log live (replays what is already on disk first). */
  tailAgent(project: StoryProject, agentId: string): Promise<AgentTail>
  /** A run's events, as its page opens on them. */
  log(project: StoryProject, agentId: string): Promise<RunEvent[]>
  /** The folder a run's work is in while it is there, or null. */
  folder(project: StoryProject, agentId: string): Promise<string | null>
  close(): Promise<void>
}

/** Poll `read` until it yields a non-undefined value; the failure names `what` went unmet. */
export async function waitFor<T>(
  read: () => T | undefined | Promise<T | undefined>,
  what: string,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

/** Let a run whose prompt said "hold" go on to its first turn. */
export async function release(project: StoryProject, agentId: string): Promise<void> {
  await writeFile(join(worktreePath(project.cwd, agentId), '.openagent', 'go'), '')
}

/**
 * Stand up one story world. The dashboard context mirrors `runDaemon`'s `startDashboard` wiring
 * piece for piece — same closures, same registry-backed stores.
 */
export async function makeWorld(): Promise<StoryWorld> {
  const home = mkdtempSync(join(tmpdir(), 'openagent-e2e-home-'))
  const startsFile = join(home, 'host-calls.jsonl')
  process.env[STARTS_FILE_ENV] = startsFile
  // The demo's distribution, as its openagent hands it down: the packages the dashboard reads.
  process.env[DISTRIBUTION_ENV] = fileURLToPath(new URL('./distribution.js', import.meta.url))

  const sessions = scriptedSessions()
  const runtime = createProjectRuntime({ env: process.env, sessions })

  const context = {
    sessions,
    startedIn: runtime.onStartedIn,
    preferences: registryPreferencesStore(),
    openAgentUpdate: null,
    projectState: async () => ({ errors: [], notes: [] }),
  }

  const repos: string[] = []
  const tails: AgentTail[] = []
  const started: Array<{ project: StoryProject; agentId: string }> = []

  const rpc: StoryWorld['rpc'] = fn => {
    return (...args) => {
      // Re-wired per call so a story's own overrides win over whatever ran before it.
      setDashboardContext(context)
      return fn(...args)
    }
  }

  const world: StoryWorld = {
    home,
    runtime,
    rpc,

    async sessions<T>(project: string, name: string, input: object = {}) {
      const called = await rpc(callModule)(project, '@openagt/sessions', name, input)
      return called.ok ? (called.output as T) : called
    },

    async hostCalls() {
      const raw = await readFile(startsFile, 'utf8').catch(() => '')
      return raw
        .split('\n')
        .filter(line => line.trim())
        .map(line => JSON.parse(line) as HostCall)
    },

    async addProject(files = {}) {
      const cwd = mkdtempSync(join(tmpdir(), 'openagent-e2e-repo-'))
      repos.push(cwd)
      await makeFixtureRepo(cwd, files)
      const adding = await rpc(callModule)(null, '@openagt/projects', 'addProject', { path: cwd })
      const added = adding.ok ? (adding.output as { ok: boolean; error?: string }) : adding
      if (!added.ok) throw new Error(`could not add the fixture repo: ${added.error}`)
      const id = projectId(resolve(cwd))
      for (const plugin of FIXTURE_PLUGINS) {
        const switched = await rpc(sendSwitchPlugin)(plugin, true, id)
        if (!switched.ok) throw new Error(`could not switch ${plugin} on in the fixture repo: ${switched.error}`)
      }
      return { id, cwd }
    },

    async startAgent(project, prompt, picks = {}) {
      const branches = { worksIn: 'branch' as const, ...picks.options?.['git-branches'] }
      const result = await world.sessions<SessionStarted>(project.id, 'start', { ...picks, prompt, options: { ...picks.options, 'git-branches': branches } })
      if (!result.ok) throw new Error(`start refused: ${result.error}`)
      started.push({ project, agentId: result.agentId })
      return result.agentId
    },

    async waitAgent(project, agentId, until, timeoutMs = 30_000) {
      const wanted = Array.isArray(until) ? until : [until]
      let last: AgentMeta | undefined
      return waitFor(
        async () => {
          last = (await rpc(onRun)(project.id, agentId)) ?? undefined
          return last && wanted.includes(last.status) ? last : undefined
        },
        `run ${agentId} to be ${wanted.join('/')} (last seen: ${JSON.stringify(last?.status)})`,
        timeoutMs,
      )
    },

    async waitRetired(project, agentId, timeoutMs = 30_000) {
      // Through the product's own read of the run's checkout: what a story
      // asserts or acts on next reads the same, so "retired" means gone from there.
      await waitFor(
        async () => ((await world.folder(project, agentId)) === null ? true : undefined),
        `run ${agentId}'s worktree to be retired`,
        timeoutMs,
      )
    },

    async waitRecorded(project, agentId, timeoutMs = 30_000) {
      await waitFor(
        async () => ((await findRun(project.cwd, agentId).catch(() => undefined)) ? true : undefined),
        `run ${agentId} to be recorded`,
        timeoutMs,
      )
    },

    async tailAgent(project, agentId) {
      const events: RunEvent[] = []
      // The stream a session's page follows: across the
      // run's records and the reclaim of its checkout, so the feed keeps the final lines even when
      // their fs.watch signal was lost.
      const stop = new AbortController()
      void (async () => {
        for await (const event of sessionsHere().events({ id: agentId, project: { id: project.id, dir: project.cwd } }, stop.signal)) if (event.kind !== 'stream-sync' && event.kind !== 'partial') events.push(event)
      })()
      const tail = { events, stop: () => stop.abort() }
      tails.push(tail)
      return tail
    },

    async log(project, agentId) {
      const read = await world.sessions<LogWindow>(project.id, 'log', { agentId })
      if ('error' in read) throw new Error(`the log was not read: ${read.error}`)
      return read.events
    },

    async folder(project, agentId) {
      const read = await world.sessions<string | null>(project.id, 'folder', { agentId })
      if (read !== null && typeof read === 'object') throw new Error(`the folder was not read: ${read.error}`)
      return read
    },

    async close() {
      for (const tail of tails) tail.stop()
      // A run is its own process and outlives the story: one still working is stopped the way
      // the Stop button stops it, and waited out, so no git of its own runs under the `rm` below.
      for (const { project, agentId } of started) {
        const working = async () => (await rpc(onRun)(project.id, agentId))?.status === 'running'
        if (!(await working())) continue
        await world.sessions(project.id, 'stop', { agentId })
        await waitFor(
          async () => ((await working()) ? undefined : true),
          `run ${agentId} to end`,
          10_000,
        ).catch(() => {})
      }
      delete process.env[STARTS_FILE_ENV]
      await rm(home, { recursive: true, force: true }).catch(() => {})
      for (const repo of repos) await rm(repo, { recursive: true, force: true }).catch(() => {})
    },
  }
  return world
}
