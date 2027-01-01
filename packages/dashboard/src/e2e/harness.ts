// The world behind the backend E2E story tests (see README.md): the dashboard's calls,
// without its server (`@openagt/ui/testing`), against throwaway state, on the scripted host (`fake-sessions.ts`),
// so a Start goes the whole production way (the RPC, the sessions, a detached session writing the files
// the dashboard reads) offline.
import { mkdtempSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV, loadHandedDown, projectId } from '@openagt/plugins'
import { type SessionMeta, type SessionMetaStatus, type SessionEvent, type LogWindow, findSession } from '@openagt/sessions'
import type { ActivityRead, Done, ModuleSession, SessionStart, SessionStarted } from '@openagt/sessions/server'
import { worktreePath } from '@openagt/sessions/folder'
import { dashboardCalls, type DashboardCalls } from '@openagt/ui/testing'
import { FIXTURE_PLUGINS, makeFixtureRepo } from './fixture.js'
import { scriptedSessions, STARTS_FILE_ENV, type HostCall } from './fake-sessions.js'

export { git } from './fixture.js'

// Re-home the process-global config home FIRST: the registry, preferences, and OpenAgent's state all
// resolve through $XDG_CONFIG_HOME at call time, and scripts/test-node.mjs gives the whole suite ONE
// shared throwaway home — so without this, story files running as sibling processes would see
// each other's registered projects in every cross-project rollup (onProjects, onWorking).
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'openagent-e2e-config-'))

/** One registered project inside a {@link StoryWorld}: a real git repo the stories act on. */
export interface StoryProject {
  /** The registry id every dashboard RPC keys by. */
  id: string
  /** The repo's checkout path on disk. */
  cwd: string
}

/** A live tail of one agent's event log: the same source the session's page follows. */
export interface SessionTail {
  /** Every event seen so far, in arrival order. Poll with {@link waitFor}. */
  events: SessionEvent[]
  stop(): void
}

/**
 * Everything one story test stands up: the dashboard's calls on a temp home, and factories for
 * registered projects. `close()` is the
 * whole teardown — it stops the sessions still working, then removes the state.
 */
export interface StoryWorld {
  /** OpenAgent's home workspace (a plain temp dir, not a registered project). */
  home: string
  /** The dashboard's calls, as its page makes them, on this world's sessions. */
  rpc: DashboardCalls
  /**
   * Call function `name` of sessions' own server part, as the pages of sessions do: `start`,
   * `message`, `stop`, `remove`. What it answers, or why the call was refused.
   */
  callSessions<T = Done>(projectId: string, name: string, input?: object): Promise<T | { ok: false; error: string }>
  /** What every start and resume of this world was handed, oldest first. */
  hostCalls(): Promise<HostCall[]>
  /**
   * Create a real git repo (initial commit included) and add it through the same function of
   * `projects` (`addProject`) the dashboard's Add-project dialog calls.
   */
  addProject(files?: Record<string, string>): Promise<StoryProject>
  /** Start an agent through the same function the launcher calls (sessions' `start`), on a branch of its own unless `picks` say it works in the project's folder; returns the session id. */
  startSession(project: StoryProject, prompt: string, picks?: Omit<SessionStart, 'prompt'>): Promise<string>
  /** The project's sessions, as a module lists them. */
  sessions(project: StoryProject): Promise<ModuleSession[]>
  /** What started or ended lately in every project. */
  activity(): Promise<ActivityRead>
  /** A session as its page shows it; none for one that is not there. */
  session(project: StoryProject, sessionId: string): Promise<SessionMeta | undefined>
  /** Poll {@link session} until the agent reports one of `until`, failing after `timeoutMs`. */
  waitSession(project: StoryProject, sessionId: string, until: SessionMetaStatus | SessionMetaStatus[], timeoutMs?: number): Promise<SessionMeta>
  /**
   * Wait until the session's tool has reclaimed the session's checkout. A session's card says `done` before
   * its tool records it and reclaims the checkout, and acting on the session in that window races
   * the tool's own git commits. The stories that act on a finished session wait here first, which is
   * also the honest reading of "finished".
   */
  waitRetired(project: StoryProject, sessionId: string, timeoutMs?: number): Promise<void>
  /**
   * Wait until the session's tool has recorded the session. A session's card says how it
   * ended a moment before its record lands there, and for a session that keeps its checkout (one
   * waiting on a question) that moment is the only window in which neither copy is readable — so
   * a story that acts on such a session waits here rather than on the card alone.
   */
  waitRecorded(project: StoryProject, sessionId: string, timeoutMs?: number): Promise<void>
  /** Follow an agent's event log live (replays what is already on disk first). */
  tailSession(project: StoryProject, sessionId: string): Promise<SessionTail>
  /** A session's events, as its page opens on them. */
  log(project: StoryProject, sessionId: string): Promise<SessionEvent[]>
  /** The folder a session's work is in while it is there, or null. */
  folder(project: StoryProject, sessionId: string): Promise<string | null>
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

/** Let a session whose prompt said "hold" go on to its first turn. */
export async function release(project: StoryProject, sessionId: string): Promise<void> {
  await writeFile(join(worktreePath(project.cwd, sessionId), '.openagent', 'go'), '')
}

/**
 * Stand up one story world.
 */
export async function makeWorld(): Promise<StoryWorld> {
  const home = mkdtempSync(join(tmpdir(), 'openagent-e2e-home-'))
  const startsFile = join(home, 'host-calls.jsonl')
  process.env[STARTS_FILE_ENV] = startsFile
  // The demo's distribution, as its openagent hands it down: the packages the dashboard reads.
  process.env[DISTRIBUTION_ENV] = fileURLToPath(new URL('./distribution.js', import.meta.url))

  const rpc = await dashboardCalls()
  const sessions = scriptedSessions((await loadHandedDown())!)

  const repos: string[] = []
  const tails: SessionTail[] = []
  const started: Array<{ project: StoryProject; sessionId: string }> = []

  const world: StoryWorld = {
    home,
    rpc,

    async callSessions<T>(project: string, name: string, input: object = {}) {
      const called = await rpc.callModule(project, '@openagt/sessions', name, input)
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
      const adding = await rpc.callModule(null, '@openagt/projects', 'addProject', { path: cwd })
      const added = adding.ok ? (adding.output as { ok: boolean; error?: string }) : adding
      if (!added.ok) throw new Error(`could not add the fixture repo: ${added.error}`)
      const id = projectId(resolve(cwd))
      for (const plugin of FIXTURE_PLUGINS) {
        const switched = await rpc.sendSwitchPlugin(plugin, true, id)
        if (!switched.ok) throw new Error(`could not switch ${plugin} on in the fixture repo: ${switched.error}`)
      }
      return { id, cwd }
    },

    async startSession(project, prompt, picks = {}) {
      const branches = { worksIn: 'branch' as const, ...picks.options?.['git-branches'] }
      const result = await world.callSessions<SessionStarted>(project.id, 'start', { ...picks, prompt, options: { ...picks.options, 'git-branches': branches } })
      if (!result.ok) throw new Error(`start refused: ${result.error}`)
      started.push({ project, sessionId: result.sessionId })
      return result.sessionId
    },

    async sessions(project) {
      const read = await world.callSessions<ModuleSession[]>(project.id, 'listed')
      if ('error' in read) throw new Error(`the sessions of ${project.id} were not read: ${read.error}`)
      return read
    },

    async activity() {
      const called = await rpc.callModule(null, '@openagt/sessions', 'activity', {})
      if (!called.ok) throw new Error(`the activity was not read: ${called.error}`)
      return called.output as ActivityRead
    },

    async session(project, sessionId) {
      const read = await world.callSessions<SessionMeta | null>(project.id, 'session', { sessionId })
      if (read && 'error' in read) throw new Error(`session ${sessionId} was not read: ${read.error}`)
      return read ?? undefined
    },

    async waitSession(project, sessionId, until, timeoutMs = 30_000) {
      const wanted = Array.isArray(until) ? until : [until]
      let last: SessionMeta | undefined
      return waitFor(
        async () => {
          last = await world.session(project, sessionId)
          return last && wanted.includes(last.status) ? last : undefined
        },
        `session ${sessionId} to be ${wanted.join('/')} (last seen: ${JSON.stringify(last?.status)})`,
        timeoutMs,
      )
    },

    async waitRetired(project, sessionId, timeoutMs = 30_000) {
      // Through the product's own read of the session's checkout: what a story
      // asserts or acts on next reads the same, so "retired" means gone from there.
      await waitFor(
        async () => ((await world.folder(project, sessionId)) === null ? true : undefined),
        `session ${sessionId}'s worktree to be retired`,
        timeoutMs,
      )
    },

    async waitRecorded(project, sessionId, timeoutMs = 30_000) {
      await waitFor(
        async () => ((await findSession(project.cwd, sessionId).catch(() => undefined)) ? true : undefined),
        `session ${sessionId} to be recorded`,
        timeoutMs,
      )
    },

    async tailSession(project, sessionId) {
      const events: SessionEvent[] = []
      // The stream a session's page follows: across the
      // session's records and the reclaim of its checkout, so the feed keeps the final lines even when
      // their fs.watch signal was lost.
      const stop = new AbortController()
      void (async () => {
        for await (const event of sessions.events({ id: sessionId, project: { id: project.id, dir: project.cwd } }, stop.signal)) if (event.kind !== 'stream-sync' && event.kind !== 'partial') events.push(event)
      })()
      const tail = { events, stop: () => stop.abort() }
      tails.push(tail)
      return tail
    },

    async log(project, sessionId) {
      const read = await world.callSessions<LogWindow>(project.id, 'log', { sessionId })
      if ('error' in read) throw new Error(`the log was not read: ${read.error}`)
      return read.events
    },

    async folder(project, sessionId) {
      const read = await world.callSessions<string | null>(project.id, 'folder', { sessionId })
      if (read !== null && typeof read === 'object') throw new Error(`the folder was not read: ${read.error}`)
      return read
    },

    async close() {
      for (const tail of tails) tail.stop()
      // A session is its own process and outlives the story: one still working is stopped the way
      // the Stop button stops it, and waited out, so no git of its own runs under the `rm` below.
      for (const { project, sessionId } of started) {
        const working = async () => (await world.session(project, sessionId))?.status === 'running'
        if (!(await working())) continue
        await world.callSessions(project.id, 'stop', { sessionId })
        await waitFor(
          async () => ((await working()) ? undefined : true),
          `session ${sessionId} to end`,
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
