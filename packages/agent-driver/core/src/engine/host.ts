import { appendFile, rm, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { appendInbox, attachments, givenRepos, promptLines, takeInbox } from '../inbox.js'
import { appendDiary, deleteRun, findRun, patchRun, type RecordDeps } from '../record-store.js'
import { logDiaryFile } from '../session-log.js'
import { isCommitId, isRunId, type RunCard, type RunPatch } from '../record.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV, isSkillName } from './names.js'
import { pickedAgent } from '../agent-picks.js'
import { callerEnv, callerNow, originUrl, LOCAL_HOST, MODULE_NAME, PUBLISH_LEVELS, isBranchName, NAME_RUNS, PICKED_PROFILE, isProfileId, type AgentPick, type ProjectRef, type Settings, type RunAct, type RunFacts, type RunFound, type RunHost, type RunInput, type RunOptions, type RunReadiness, type RunRef, type RunRequest, type InboxLine, type PromptLine, type RunAgent, sessionsHome, byField, STOPPED_ACT, worksInFolder } from '@openagt/hooks'
import { dropInFolder, dropScratch, sessionFolder, sessionsHomeOf, discardWorktree, worktreePath } from '@openagt/git-branches'
import { listedRuns, liveCard, ownFolder, workedIn, runEvents, runsChangedHere, standing, type RunReadsDeps } from '../reads/run-reads.js'
import { handedDownSettings, installedSkillsWords, runProfile } from './profile.js'
import { inboxPath, liveDir } from './live-card.js'
import { isPublish, NO_PUBLISH, projectFolders } from './records.js'
import { takesRequests } from './git-host.js'
import { isPidAlive, waitingPath } from './run-lock.js'
import { profileLoginFor, detachResume, detachRun, GIT_ACCOUNT_ENV, readyToRun, spawnResume, spawnRun } from './runner.js'
import type { RunRequest as AskedRun } from './run.js'
import { nameHandOver } from './title.js'
import { ReadyNaming } from './ready-naming.js'
import { nameStarted, withStartedNames } from './started-names.js'
import { codingAgents } from '../agents.js'
import { agentDefaults, inForce } from '../in-force.js'
import { readPersonal } from './config.js'
import { refusedImages } from '../images.js'
import { refusedFiles } from '../files.js'
import { readSkillFile } from '../skill-files.js'
import { stopLeft, type StopLeftDeps } from './left-running.js'

/**
 * This computer's host (`run.host`, #2394): a run started here is a process of its own, detached,
 * answered with its id at once (`runner.ts`); what a person says to it goes through its inbox
 * while it works, and resumes it once it has ended; a Stop is a signal to the process its card
 * names. Nothing waits in memory: a run's state is its files, the live card in its checkout and
 * its record, so a host made again finds every run where it was.
 */

/** What this computer's host works with; the real one when absent. A demo scripts the runs' processes (`spawnRun`, `spawnResume`). */
export interface LocalHostDeps {
  spawnRun?: typeof spawnRun
  spawnResume?: typeof spawnResume
  /** Whether a run on the coding agent `driver` (the distribution's first when none is named) can start here, working as `login` at the git host when one is named; one that `publishes` nothing needs no account there. */
  ready?: (dir: string, driver: string | undefined, login?: string, publishes?: boolean) => Promise<RunReadiness>
  /** The account at the git host a run on `profile` works as when it names none: its profile's. */
  loginFor?: (dir: string, profile: string | undefined) => Promise<string | undefined>
  isAlive?: (pid: number) => boolean
  /** This computer's name, as the cards of its runs say it. */
  host?: string
  /** How long a Stop waits for a run that is starting to name its process. */
  startingMs?: number
  /** The settings a run's picks for every next run are read from: the distribution's. */
  settings?: () => Promise<Settings>
  /** Where a run's name is asked as it starts: the naming sessions this process keeps waiting. */
  naming?: Pick<ReadyNaming, 'names' | 'name' | 'prepare'>
  /** The coding agents, which say how one of their sessions is picked back up: the distribution's. */
  agents?: () => Promise<readonly RunAgent[]>
  /** How what a deleted run left running is found and stopped: this computer's processes. */
  leftovers?: StopLeftDeps
  /** Whether a pull request can be opened at the host of `remote`, a repository's address, as one of OpenAgent's accounts there: the modules' (`account.access`). */
  takesRequests?: (remote: string) => Promise<boolean>
  /** Whether the project's folder has an `origin` remote, the one every push goes to: its git's. */
  hasOrigin?: (dir: string) => Promise<boolean>
}

/** How long the launcher's check is taken as passing once it passed: see `keptReady`. */
const READY_KEPT_MS = 60_000

/** How long a Stop waits for a run just started to name its process: as long as a page shows a run as starting. */
const STARTING_MS = 30_000

export function localHost(deps: LocalHostDeps = {}): RunHost {
  const ready = deps.ready ?? ((dir, driver, login, publishes) => readyToRun(dir, driver, { ...(login !== undefined ? { login } : {}), ...(publishes === false ? { publishes } : {}) }))
  const loginFor = deps.loginFor ?? (async (dir, profile) => profileLoginFor(dir, await runProfile(profile, await handedDownSettings())))
  const isAlive = deps.isAlive ?? isPidAlive
  const here = deps.host ?? hostname()
  const startingMs = deps.startingMs ?? STARTING_MS
  const settings = deps.settings ?? (() => handedDownSettings())
  // A session with no project is recorded in the projects it has copies of too: a delete or a late fact goes to each.
  const logs = { projects: projectFolders(settings) }
  const naming = (): Pick<ReadyNaming, 'names' | 'name' | 'prepare'> => deps.naming ?? (readyNaming ??= new ReadyNaming())
  const requestsAt = deps.takesRequests ?? (remote => takesRequests(remote))
  const hasOrigin = deps.hasOrigin ?? (async dir => (await originUrl(dir)) !== undefined)

  /**
   * The launcher's check (`check`), a passing one kept {@link READY_KEPT_MS} per place, coding agent
   * and caller: the launcher asks it as it opens and at each change of its picks, and each ask runs
   * the coding agent's CLI twice. A problem is asked again each time, so a fix is seen at once; a
   * Start asks anew whatever the launcher said.
   */
  const passed = new Map<string, { at: number; readiness: Promise<RunReadiness> }>()
  const keptReady = (dir: string, driver: string | undefined, publishes: boolean): Promise<RunReadiness> => {
    const key = JSON.stringify([dir, driver ?? null, publishes, callerNow() ?? null])
    const known = passed.get(key)
    if (known && Date.now() - known.at < READY_KEPT_MS) return known.readiness
    const entry = { at: Date.now(), readiness: ready(dir, driver, undefined, publishes) }
    passed.set(key, entry)
    const forget = () => {
      if (passed.get(key) === entry) passed.delete(key)
    }
    entry.readiness.then(readiness => {
      if (readiness.problems.length > 0 || readiness.warnings.length > 0) forget()
    }, forget)
    return entry.readiness
  }

  /**
   * The options with an Auto level the project can reach, so every Start goes as far whichever page
   * sent it: with no `origin` nothing leaves this computer, so the level stops at the commit; where
   * no module has an account of OpenAgent's at the host of the project's address, no pull request is
   * opened as one, so it stops at the branch. A session with no project takes each of its copies of
   * repos as far as picked, whatever host each is on.
   */
  const reachable = async (project: ProjectRef | undefined, options: RunOptions): Promise<RunOptions> => {
    if (project === undefined || options.publish === undefined) return options
    const level = PUBLISH_LEVELS.indexOf(options.publish)
    if (level <= PUBLISH_LEVELS.indexOf('commit')) return options
    if (!(await hasOrigin(project.dir))) return { ...options, publish: 'commit' }
    return level <= PUBLISH_LEVELS.indexOf('branch') || (project.remote !== undefined && (await requestsAt(project.remote))) ? options : { ...options, publish: 'branch' }
  }
  /** The coding agent a run that names none is on: the distribution's first. */
  const firstAgent = async (): Promise<string | undefined> => (await codingAgents().catch(() => []))[0]?.id
  /** How this host's runs are read: its summaries name it, and each coding agent says how its sessions are picked back up. */
  const reads: RunReadsDeps = { host: LOCAL_HOST, here, isAlive, agents: () => deps.agents?.() ?? codingAgents() }
  /** Whether runs started here are named: the person's setting, read as each run starts; a store that cannot be read names them. */
  const namesRuns = (): Promise<boolean> => settings().then(read => read.get(NAME_RUNS), () => true)

  /**
   * A run's name, asked as the run is started rather than once its process is up: of a naming
   * session waiting for the project's runs, it is in about a second after Start. The run is handed
   * a file to find it in, and this host lists the run with it meanwhile (`started-names.ts`). Asked only
   * where the Start brings none of its own and the person names runs: read here, so a run a
   * schedule starts is named exactly as one a person starts is.
   */
  const nameAsStarted = async (dir: string, prompt: string, driver: string | undefined, title: RunRequest['title']): Promise<{ title: RunRequest['title']; started: (id: string) => void; failed: () => void }> => {
    const none = { started: () => {}, failed: () => {} }
    // A name the Start brings (a ticket's title) is listed from the first moment, as one asked here is.
    if (title !== undefined) return { title, ...none, ...(title !== false ? { started: (id: string) => nameStarted(id, title) } : {}) }
    if (!(await namesRuns())) return { title: false, ...none }
    const agent = driver ?? (await firstAgent())
    if (agent === undefined || !naming().names(prompt)) return { title: undefined, ...none }
    const stop = new AbortController()
    const name = naming().name(dir, prompt, agent, stop.signal)
    return { title: name, started: id => nameStarted(id, name), failed: () => stop.abort() }
  }

  const working = (dir: string, id: string): Promise<boolean> => workingHere(dir, id, here, isAlive)

  /**
   * The run's card once it names the run's process, or says it ended. A run just started has
   * neither yet: a Stop then waits for it, as long as a run may take to start, rather than being
   * lost while the run goes on.
   */
  const cardOnceUp = async (dir: string, id: string): Promise<RunCard | undefined> => {
    const deadline = Date.now() + startingMs
    for (;;) {
      const card = await cardOf(dir, id)
      if ((card && (card.status !== 'running' || processOf(card).pid !== undefined)) || Date.now() >= deadline) return card
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }

  const resume = async (run: RunRef, input: RunInput): Promise<void> => {
    if (input.text === undefined && input.answer === undefined) throw new Error('A run goes on with a message or an answer.')
    await refuseAttachments(input)
    await detachResume(
      placeOf(run.project),
      {
        id: run.id,
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...attachments(input),
        ...(input.answer !== undefined ? { answer: input.answer } : {}),
        ...(input.publish !== undefined ? { publish: input.publish } : {}),
        ...(input.repos !== undefined && input.repos.length > 0 ? { repos: input.repos } : {}),
      },
      deps.spawnResume ? { spawn: deps.spawnResume } : {},
    )
  }

  /** `change`, which changes a run from here: a list asked once it is done is read after it, never answered by one being read meanwhile. */
  const thenListedAnew =
    <A extends unknown[], R>(change: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> =>
      change(...args).finally(() => runsChangedHere(reads))

  return {
    id: LOCAL_HOST,
    label: 'This computer',

    // A Start is near, on these picks (the launcher opened, or its picks changed): the naming
    // session that run will take is started now, while the person types, unless one already waits.
    async check({ project, options: given }) {
      const dir = placeOf(project)
      const driver = (await withPicks(given, settings))['agent-driver']?.driver
      void (async () => {
        const agent = driver ?? (await firstAgent())
        if (agent !== undefined && (await namesRuns())) await naming().prepare(dir, agent)
      })().catch(() => {})
      return keptReady(dir, driver, !worksInFolder(given))
    },

    start: thenListedAnew(async ({ project, prompt, images, files, options: picked, title }) => {
      const given = await reachable(project, picked)
      refuse(project, given)
      await refuseAttachments({ images, files })
      // A run whose options name no profile, or no coding agent, is on the ones picked for every next run on this computer.
      const dir = placeOf(project)
      const options = await withDefaults(await withPicks(given, settings), dir, reads.agents)
      const driver = options['agent-driver']?.driver
      // A run is refused before it spends a checkout when its coding agent cannot start, or the account it works as cannot be used here.
      const login = options.github?.account ?? (await loginFor(dir, options.profiles?.profile))
      const readiness = await ready(dir, driver, login, !worksInFolder(options))
      if (readiness.problems.length > 0) throw new Error(readiness.problems.join(' '))
      const naming = await nameAsStarted(dir, prompt, driver, title)
      const name = nameHandOver(naming.title)
      const started = await detachRun(dir, { prompt, ...attachments({ images, files }), ...(driver !== undefined ? { driver } : {}), ...asked(options), env: { ...picks(options), ...name.env } }, deps.spawnRun ? { spawn: deps.spawnRun } : {}).catch((err: unknown) => {
        naming.failed()
        throw err
      })
      name.started()
      naming.started(started.id)
      return { id: started.id }
    }),

    resume: thenListedAnew(resume),

    steer: thenListedAnew(async (run, line) => {
      if (line.kind === 'message') await refuseAttachments(line)
      const dir = placeOf(run.project)
      const said = await intoInbox(dir, run.id, [line], here, isAlive)
      // No process of the run works: the line waits, and a resume sends it.
      await waitFor(dir, run.id, said === 'taken' ? [] : said === 'idle' ? [line] : said.left, deps.spawnResume)
    }),

    stop: thenListedAnew(async (run, opts = {}) => {
      const card = await cardOnceUp(placeOf(run.project), run.id)
      const { pid, host } = processOf(card)
      if (!card || (card.status === 'running' && pid === undefined)) throw new Error('It has not started yet.')
      if (card.status !== 'running') throw new Error('It had already ended.')
      if (host !== here) throw new Error(`This run is on ${host ?? 'another computer'}.`)
      if (pid === undefined || !isAlive(pid)) throw new Error('Its process had already ended.')
      try {
        // The run's process asks its agent to end the turn where it is, as Esc does in Claude Code.
        process.kill(pid, 'SIGINT')
        // A second signal ends the agent's process tree at once (`run.ts`): of another kind, so the two are never taken for one.
        if (opts.force) process.kill(pid, 'SIGTERM')
      } catch {
        // Gone between the look and the signal.
        throw new Error('Its process had already ended.')
      }
      // The signal says nothing of who sent it: the run's log does, before the end its process writes.
      await noteOn(placeOf(run.project), run.id, { act: STOPPED_ACT, ...byField(opts.by) }, logs)
    }),

    note: thenListedAnew(async (run, act) => {
      if (!isRunId(run.id)) throw new Error(`invalid session id: ${run.id}`)
      await noteOn(placeOf(run.project), run.id, act, logs)
    }),

    delete: thenListedAnew(async run => {
      if (!isRunId(run.id)) throw new Error(`invalid session id: ${run.id}`)
      const dir = placeOf(run.project)
      if ((await cardOf(dir, run.id))?.status === 'running') throw new Error('that session is still going; stop it before deleting it')
      // What it left running goes with it: the only stop nobody asks for (#2608). A process working
      // in its folder would also hold the folder.
      await stopLeft([{ dir, ...(run.project ? { projectId: run.project.id } : {}) }], run.id, undefined, deps.leftovers)
      await dropFolder(dir, run.id)
      // Then the record that put the row in the list. A run with none (its checkout was all there
      // was, or a delete stopped half-way) is done once its folder is.
      if (await findRun(dir, run.id).catch(() => undefined)) {
        const removed = await deleteRun(dir, run.id, logs)
        if (!removed.ok) throw new Error(removed.error)
      }
    }),

    record: thenListedAnew(async (run, facts) => {
      const patch = patchOf(facts)
      if (patch === undefined) throw new Error('Nothing of this is kept on a run\'s record.')
      if (!(await patchRun(placeOf(run.project), run.id, patch, logs).catch(() => false))) throw new Error('the record was not updated')
    }),

    // A run just started goes by the name asked for it as it started, until its record has one.
    async list(project, wanted = {}) {
      return withStartedNames(await listedRuns(placeOf(project), project?.id, wanted, reads))
    },

    async find(run) {
      if (!isRunId(run.id)) return undefined
      const dir = placeOf(run.project)
      const folder = await ownFolder(dir, run.id)
      const [live, record] = await Promise.all([folder !== undefined ? liveCard(folder.path, run.id) : undefined, findRun(dir, run.id).catch(() => undefined)])
      if (folder === undefined && !record) return undefined
      const card = standing(record, live) ?? {}
      const inFolder = run.project !== undefined && workedIn(card) === 'folder'
      return foundOf(card, inFolder ? { path: dir, branch: undefined } : folder !== undefined ? { path: folder.path, branch: folder.branch } : undefined, here)
    },

    events(run, signal) {
      return runEvents(placeOf(run.project), run.id, signal)
    },

    skillFile: file => readSkillFile(file),
  }
}

/**
 * Where a run's work is, by its card as it stands (its live card's facts over its record's, fact by
 * fact, so the pull request a dashboard wrote on the record is kept): its checkout while it has one,
 * at the branch it has out then, since an agent renames its branch as it works and its card learns
 * the name at the end. A run that ended here with no pull request and nothing landed changed nothing
 * (#1850): its tool deletes a branch with its checkout only when the branch holds nothing.
 */
function foundOf(card: Partial<RunCard>, checkout: { path: string; branch: string | undefined } | undefined, here: string): RunFound {
  const caller = card.caller ?? {}
  const text = (key: string): string | undefined => (typeof caller[key] === 'string' ? (caller[key] as string) : undefined)
  const host = text('host')
  const base = text('base')
  const baseCommit = text('baseCommit')
  const landed = text('landed')
  const started = text('for')
  const branch = checkout?.branch ?? card.branch
  const options = isMap(caller['options']) ? (caller['options'] as RunOptions) : undefined
  const earlierPrs = Array.isArray(caller['earlierPrs']) ? (caller['earlierPrs'] as unknown[]).filter(isPullRequest) : undefined
  const copyPrs = Array.isArray(caller['copyPrs']) ? (caller['copyPrs'] as unknown[]).filter(isCopyPullRequest) : undefined
  const setAside = Array.isArray(caller['setAside']) ? (caller['setAside'] as unknown[]).filter(isCommitId) : undefined
  const record = card.status === undefined ? undefined : {
    status: card.status,
    ...(card.startedAt !== undefined ? { startedAt: card.startedAt } : {}),
    ...(card.endedAt !== undefined ? { endedAt: card.endedAt } : {}),
    ...(card.intent !== undefined ? { prompt: card.intent } : {}),
    ...(card.title !== undefined ? { title: card.title } : {}),
    ...(started !== undefined ? { for: started } : {}),
    ...(options ? { options } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(card.pr ? { pr: { number: card.pr.number, url: card.pr.url } } : {}),
    ...(earlierPrs?.length ? { earlierPrs } : {}),
    ...(copyPrs?.length ? { copyPrs } : {}),
    ...(base !== undefined ? { base } : {}),
    ...(baseCommit !== undefined ? { baseCommit } : {}),
    ...(landed !== undefined ? { landed } : {}),
    ...(setAside?.length ? { setAside } : {}),
  }
  const ended = card.status === 'done' || card.status === 'failed' || card.status === 'stopped'
  return {
    ...(checkout ? { checkout: checkout.path } : {}),
    ...(record ? { record } : {}),
    changedNothing: !card.pr && landed === undefined && ended && host === here,
  }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A pull request as a record keeps it: its number and its address. */
function isPullRequest(value: unknown): value is { number: number; url: string } {
  return isMap(value) && typeof value['number'] === 'number' && typeof value['url'] === 'string'
}

/** A pull request of one of the run's copies, by the copy's name. */
function isCopyPullRequest(value: unknown): value is { repo: string; number: number; url: string; branch?: string } {
  const branch = (value as Record<string, unknown> | null)?.['branch']
  return isPullRequest(value) && typeof (value as Record<string, unknown>)['repo'] === 'string' && (branch === undefined || typeof branch === 'string')
}

/** Where a run of `project` is started and found: the project's folder, or the sessions home for a session with no project. */
/**
 * Write in a run's log what was done to it from outside its agent (`RunHost.note`): in the diary of
 * its checkout while it has one, which its process copies onto its record as each leg ends; and on
 * its record too, once it ended, when no process of it will. Never throws: the deed is done.
 */
async function noteOn(dir: string, id: string, act: RunAct, logs: RecordDeps): Promise<void> {
  const line = { kind: 'act', ...act, at: new Date().toISOString() }
  const folder = await ownFolder(dir, id).catch(() => undefined)
  if (folder !== undefined) await appendFile(join(liveDir(folder.path), logDiaryFile(id)), JSON.stringify(line) + '\n').catch(() => {})
  const live = folder !== undefined ? await liveCard(folder.path, id) : undefined
  if (live?.status !== 'running') await appendDiary(dir, id, [line], logs).catch(() => false)
}

/** Whether the run's live card says it is working, on `here`, under a process that is alive. */
async function workingHere(dir: string, id: string, here: string, isAlive: (pid: number) => boolean): Promise<boolean> {
  const card = await liveCard(await checkoutOf(dir, id), id)
  const { pid, host } = processOf(card)
  return card?.status === 'running' && pid !== undefined && host === here && isAlive(pid)
}

/**
 * Put `lines` in the inbox of the run `id` of `dir` while a process of it works on `here`: `taken`
 * once they are there and the process still works; `idle` when none works, and nothing was written.
 * A run that ended while they were on their way left them in an inbox nobody reads: what is there
 * is taken back, `left`, for the caller to have wait for the run's next leg.
 */
async function intoInbox(dir: string, id: string, lines: readonly InboxLine[], here: string, isAlive: (pid: number) => boolean): Promise<'taken' | 'idle' | { left: InboxLine[] }> {
  if (!(await workingHere(dir, id, here, isAlive))) return 'idle'
  const inbox = inboxPath(await checkoutOf(dir, id))
  for (const line of lines) await appendInbox(inbox, line)
  if (await workingHere(dir, id, here, isAlive)) return 'taken'
  return { left: await takeInbox(inbox) }
}

/**
 * Lines for a run no process of which works: they wait, in the order they came, and one resume sends them all, after
 * what waited before them. A process of the run that is ending its turn, or a resume already on its way, takes them
 * first, in that order. One resume each, waiting on the run's lock, went in whatever order the lock let them.
 */
async function waitFor(dir: string, id: string, lines: readonly InboxLine[], spawn: typeof spawnResume | undefined): Promise<void> {
  const waiting = waitingPath(dir, id)
  for (const each of lines) await appendInbox(waiting, each)
  if (promptLines(lines).length > 0) await detachResume(dir, { id, inbox: true }, spawn ? { spawn } : {})
}

/**
 * Hand a message to the run `id` of `dir` while a process of it works on this computer, as a person's
 * Enter does: its agent reads it at its next step, in the turn under way (one the agent cannot take
 * now waits for the turn's end, and goes as the next prompt). With `now`, a command the agent waits
 * on does not hold the message, as with a person's Send now: it goes on in the background. Whether
 * its inbox has it. When none works, nothing is said to the run: what goes on with an ended run is
 * its caller's. A run that ended as the message came never gets it; whatever came with it waits for
 * the run's next leg, as a person's does.
 */
export async function handWhileWorking(dir: string, id: string, message: Extract<InboxLine, { kind: 'message' }> & { id: string }, { now = false, ...deps }: Pick<LocalHostDeps, 'isAlive' | 'host' | 'spawnResume'> & { now?: boolean } = {}): Promise<boolean> {
  const said = await intoInbox(dir, id, [message, ...(now ? [{ kind: 'now' as const }] : [])], deps.host ?? hostname(), deps.isAlive ?? isPidAlive)
  if (said === 'taken') return true
  // A Send now acts on a turn that runs: with none, it is done.
  if (said !== 'idle') await waitFor(dir, id, said.left.filter(line => line.kind !== 'now' && !(line.kind === 'message' && line.id === message.id)), deps.spawnResume)
  return false
}

function placeOf(project: ProjectRef | undefined): string {
  return project?.dir ?? sessionsHome()
}

/** The own folder of a run, which holds its live record: its checkout of the project, the folder in its place of a run that works in the project's own, or a session's folder. */
export async function checkoutOf(dir: string, id: string): Promise<string> {
  const home = await sessionsHomeOf(dir)
  return home !== undefined ? sessionFolder(home, id) : worktreePath(dir, id)
}

/**
 * A deleted run's folder gone, whatever it holds: a session's folder in the sessions home, or the
 * run's checkout of the project, its uncommitted work with it, and its scratch folder (the session is being thrown away;
 * git-branches' Remove worktree would keep a checkout holding any). Its branch and its commits
 * stay: a branch may carry merged work or an open pull request, and that is git's. A folder that is
 * no git worktree is left alone, and the delete refused.
 */
async function dropFolder(dir: string, id: string): Promise<void> {
  const home = await sessionsHomeOf(dir)
  if (home !== undefined) {
    await rm(sessionFolder(home, id), { recursive: true, force: true })
    return
  }
  // One that worked in the project's folder has no checkout: what it did there is the person's now, and stays.
  if (await dropInFolder(dir, id, 'all')) return
  const checkout = worktreePath(dir, id)
  if (await stat(checkout).then(found => found.isDirectory(), () => false)) {
    const dropped = await discardWorktree(dir, checkout)
    if (!dropped.ok) throw new Error(`its folder ${checkout} is not a git worktree; left alone`)
  }
  // Its scratch folder, in its session's folder, whatever still uses it, and whether its checkout went now or before.
  await dropScratch(sessionsHome(), id, 'all')
}

/**
 * What a run's record keeps of the facts a module found out once the run's process was gone: its
 * pull request, and the work landed, the branch's last commit with the commit its work began at,
 * which the record keeps as the run's own tools do. None when the facts hold neither.
 */
function patchOf(facts: RunFacts): RunPatch | undefined {
  const pr = facts.github?.pr
  const copyPrs = facts.github?.copyPrs?.filter(isCopyPullRequest).map(({ repo, number, url, branch }) => ({ repo, number, url, ...(branch !== undefined ? { branch } : {}) }))
  const branches = facts['git-branches']
  const landed = branches?.landed !== undefined && branches.baseCommit !== undefined ? { commit: branches.landed, from: branches.baseCommit } : undefined
  const setAside = Array.isArray(branches?.setAside) ? branches.setAside.filter(isCommitId) : undefined
  if (!pr && !landed && !copyPrs?.length && !setAside?.length) return undefined
  return { ...(pr ? { pr: { number: pr.number, url: pr.url } } : {}), ...(landed ? { landed } : {}), ...(copyPrs?.length ? { copyPrs } : {}), ...(setAside?.length ? { setAside } : {}) }
}

/** A run's card as it stands: its live one while it has a checkout, its record's once it has none. */
export async function cardOf(dir: string, id: string): Promise<RunCard | undefined> {
  return (await liveCard(await checkoutOf(dir, id), id)) ?? (await findRun(dir, id))
}

/** The process a card names, and the computer it is on: any tool's, as a reader of the card finds them. */
export function processOf(card: RunCard | undefined): { pid?: number; host?: string } {
  const pid = card?.caller?.['pid']
  const host = card?.caller?.['host']
  return { ...(typeof pid === 'number' ? { pid } : {}), ...(typeof host === 'string' ? { host } : {}) }
}

/** Refuse images and files a run cannot be handed, in words for the person ({@link refusedImages}, {@link refusedFiles}): before anything is spent, or said to the run. */
async function refuseAttachments({ images, files }: { images?: unknown; files?: unknown }): Promise<void> {
  const refused = (await refusedImages(images)) ?? (await refusedFiles(files))
  if (refused !== undefined) throw new Error(refused)
}

/**
 * Picks that cannot make a run, refused before anything is spent: what a session with no project
 * has no git for, and names that are not names. The run's process
 * reads its picks off its command line and its environment: only what reads as the thing it names goes there.
 */
function refuse(project: ProjectRef | undefined, options: RunOptions): void {
  const branches = options['git-branches'] ?? {}
  if (!project && (branches.base !== undefined || branches.branch !== undefined || options.github?.prBase !== undefined || options.skills?.project !== undefined)) {
    throw new Error('A session with no project has no git: no branch to start from or work on, and no project skills.')
  }
  if (branches.worksIn !== undefined && branches.worksIn !== 'folder' && branches.worksIn !== 'branch') throw new Error("A run works in the project's folder or on a branch of its own.")
  if (worksInFolder(options)) {
    if (!project) throw new Error('A session with no project has no project folder to work in.')
    if (branches.branch !== undefined || branches.base !== undefined) throw new Error("A session that works in the project's folder is on the branch the folder has out: it starts from no other.")
    if (options.publish !== undefined && options.publish !== 'commit') throw new Error("A session that works in the project's folder publishes nothing: publishing takes a branch of its own.")
    if (options.skills?.project !== undefined && options.skills.project !== 'all') throw new Error("A session that works in the project's folder has all of the project's skills: leaving some out takes a branch of its own.")
  }
  if (branches.branch !== undefined && branches.base !== undefined) throw new Error('A run given a branch to work on starts from no other.')
  if (options.github?.account !== undefined && !/^\S+$/.test(options.github.account)) throw new Error('An account is named by its login.')
  // The branch a pull request goes into ends up on the run's command line: only a branch name goes there.
  if (options.github?.prBase !== undefined && !isBranchName(options.github.prBase)) throw new Error(`not a branch name: ${String(options.github.prBase)}`)
  const profile = options.profiles?.profile
  if (profile !== undefined && !isProfileId(profile)) throw new Error('A profile is named by its id.')
  const kept = options.skills?.project
  if (kept !== undefined && kept !== 'all' && kept !== 'none' && !kept.every(isSkillName)) throw new Error('Skills are named by their names.')
  const installed = options.skills?.installed
  if (installed !== undefined && !Object.entries(installed).every(([name, on]) => isSkillName(name) && typeof on === 'boolean')) throw new Error('Installed skills are named by their names, each on or off.')
  if (options.plugins?.without?.every(name => MODULE_NAME.test(name)) === false) throw new Error('Plugins are named by their names.')
}

/** What the run's own process is asked on its command line (`runArgs`). */
function asked(options: RunOptions): Omit<AskedRun, 'prompt'> {
  const agent = options['agent-driver'] ?? {}
  const branches = options['git-branches'] ?? {}
  return {
    ...(agent.model !== undefined ? { model: agent.model } : {}),
    ...(agent.effort !== undefined ? { effort: agent.effort } : {}),
    ...(agent.context !== undefined ? { context: agent.context } : {}),
    ...(options.publish !== undefined ? { publish: options.publish } : {}),
    ...(branches.base !== undefined ? { base: branches.base } : {}),
    ...(branches.branch !== undefined ? { branch: branches.branch } : {}),
    ...(branches.worksIn === 'folder' ? { inFolder: true as const } : {}),
    ...(branches.repos !== undefined && branches.repos.length > 0 ? { repos: branches.repos } : {}),
    ...(branches.projects !== undefined && branches.projects.length > 0 ? { projects: branches.projects } : {}),
    ...(options.github?.prBase !== undefined ? { prBase: options.github.prBase } : {}),
  }
}

/** The picks the run's own process reads off its environment: the account it works as, its profile, the plugins it goes without, the project's skills it gets and the installed ones. */
function picks(options: RunOptions): Record<string, string> {
  const profile = options.profiles?.profile
  const without = options.plugins?.without
  const project = options.skills?.project
  const installed = options.skills?.installed
  return {
    // On a machine shared by a team, who the run is for: the run keeps it on its record.
    ...callerEnv(options.caller),
    ...(options.github?.account !== undefined ? { [GIT_ACCOUNT_ENV]: options.github.account } : {}),
    ...(profile !== undefined ? { [PROFILE_ENV]: profile } : {}),
    // Set, even to nothing: a session that goes without none of them, where its profile leaves some out.
    ...(without !== undefined ? { [PLUGINS_WITHOUT_ENV]: without.join(',') } : {}),
    ...(project !== undefined ? { [PROJECT_SKILLS_ENV]: project === 'all' || project === 'none' ? project : project.join(',') } : {}),
    ...(installed !== undefined && Object.keys(installed).length > 0 ? { [INSTALLED_SKILLS_ENV]: installedSkillsWords(installed) } : {}),
  }
}


/** The naming sessions this process keeps waiting for the runs it starts, made at the first that is named. */
let readyNaming: ReadyNaming | undefined

/**
 * The run's options, on the picks made for every next run on this computer where they name none:
 * the profile picked (`PICKED_PROFILE`), and the coding agent with its model and effort: the run's
 * own where its options name an agent, else its profile's, else the one picked (`PICKED_AGENT`). A
 * store that cannot be read picks none.
 */
async function withPicks(options: RunOptions, settings: () => Promise<Settings>): Promise<RunOptions> {
  const read = await settings().catch(() => undefined)
  const pickedProfile = options.profiles?.profile ?? (await read?.get(PICKED_PROFILE).catch(() => undefined))
  const profiled = pickedProfile === undefined ? options : { ...options, profiles: { ...options.profiles, profile: pickedProfile } }
  const asked = options['agent-driver'] ?? {}
  if (asked.driver !== undefined || read === undefined) return profiled
  const picked: AgentPick = await pickedAgent(read, pickedProfile).catch(() => ({}))
  const agent = { ...(picked.driver !== undefined ? { driver: picked.driver } : {}), ...(picked.model !== undefined ? { model: picked.model } : {}), ...(picked.effort !== undefined ? { effort: picked.effort } : {}), ...(picked.context !== undefined ? { context: picked.context } : {}) }
  return Object.keys(agent).length === 0 ? profiled : { ...profiled, 'agent-driver': { ...asked, ...agent } }
}

/** How long a start waits on what the agent runs where nothing is picked: its list of models is kept, so only a start before the first answer waits. */
const DEFAULTS_MS = 8_000

/**
 * The run's options with the model and the effort it is on where they name none (`in-force.ts`): the
 * ones the launcher shows. An agent that cannot say in time runs on whatever it takes by itself.
 */
async function withDefaults(options: RunOptions, dir: string, agents: () => Promise<readonly RunAgent[]>): Promise<RunOptions> {
  const asked = options['agent-driver'] ?? {}
  if (asked.model !== undefined && asked.effort !== undefined) return options
  const offered = await agents().catch((): RunAgent[] => [])
  const agent = asked.driver === undefined ? offered[0] : offered.find(one => one.id === asked.driver)
  if (!agent) return options
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), DEFAULTS_MS)
    timer.unref()
  })
  const defaults = await Promise.race([readPersonal(dir, () => {}).then(personal => agentDefaults(agent, { cwd: dir, personal })), late]).catch(() => undefined)
  clearTimeout(timer)
  return defaults ? { ...options, 'agent-driver': { ...asked, ...inForce(asked, defaults) } } : options
}
