import { appendFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { worktreePath } from '../folder/own-folder.js'
import { sessionFolder } from '../folder/session-folders.js'
import { dropScratch } from '../folder/scratch.js'
import { dropInFolder } from '../folder/in-folder.js'
import { worksInFolder } from '../folder/branches-options.js'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { appendInbox, attachments, promptLines, takeInbox, logDiaryFile, isPidAlive, refusedImages, refusedFiles, readSkillFile, type InboxLine, type PromptLine, type CodingAgent, type DriverReadiness } from '@openagt/agent-driver'
import { byField, type By } from '../by.js'
import { isCommitId, isSessionId, type SessionCard, type SessionPatch } from '../record.js'
import { givenRepos } from './given.js'
import { appendDiary, deleteSession, findSession, patchSession, type RecordDeps } from '../record-store.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { isSkillName } from '../skills-options.js'
import { callerEnv, callerNow } from '@openagt/team'
import { originUrl } from '@openagt/git'
import type { SessionPlugin } from '../plugin.js'
import { MODULE_NAME, type Plugins, type ProjectRef, type Settings, OPENAGENT_DIR } from '@openagt/plugins'
import { folderPart, folderPartFor } from './folder-part.js'
import { PROFILES } from '../profiles-setting.js'
import { isProfileId, type Profile } from '../profiles.js'
import type { SessionFacts, SessionQuestion, SessionSummary, SessionsWanted } from '../session-summary.js'
import { AUTOMATIC_ACCOUNT, type SessionOptions } from '../session-options.js'
import { sessionsHomeOf, sessionsHome } from '@openagt/local-data'
import { NAME_SESSIONS } from '../name-sessions.js'
import { agentOver } from '../picks-over.js'
import { profileOptions } from '../profile-options.js'
import type { SessionEvent } from '../log/session-event.js'
import { copyPullRequests, listedSessions, liveCard, ownFolder, sessionEvents, sessionsChangedHere, type SessionReadsDeps } from '../reads/session-reads.js'
import { installedSkillsWords, sessionProfile } from './profile.js'
import { inboxPath, liveDir } from './live-card.js'
import { NO_PUBLISH, projectFolders } from './records.js'
import { isPublish, PUBLISH_LEVELS } from '../on-git-host.js'
import { takesRequests } from './git-host.js'
import { lockHolder, waitingPath } from './session-lock.js'
import { ACCOUNT_ENV, profileLoginFor, detachResume, detachSession, GIT_ACCOUNT_ENV, readyToRun, spawnResume, spawnSession, type SessionOn } from './runner.js'
import type { SessionRequest } from './session.js'
import { oneAtATime } from './one-at-a-time.js'
import { STARTING_AT_MOST_MS } from '../starting.js'
import { STOPPED_ACT } from '../stopped.js'
import { nameHandOver, type StartName } from './title.js'
import { eventsSoFar, type SessionFeedEvent } from '../log/stream.js'
import { pendingChoices, sessionQuestion } from '../log/open-choices.js'
import { liveScreen } from '../log/screens.js'
import { ReadyNaming, namingSetup } from './ready-naming.js'
import { nameStarted, withStartedNames } from './started-names.js'
import { codingAgents } from '../agents.js'
import { startsOn } from '../starts-on.js'
import { readPersonal } from './config.js'
import { stopLeft, type StopLeftDeps } from './left-running.js'

/**
 * This computer's host (#2394), which the dashboard asks for its sessions: a session started here is a process of its own, detached,
 * answered with its id at once (`runner.ts`); what a person says to it goes through its inbox
 * while it works, and resumes it once it has ended; a Stop is a signal to the process its card
 * names. Nothing waits in memory: a session's state is its files, the live card in its checkout and
 * its record, so a host made again finds every session where it was.
 */

/** Which session is meant: its id, and the project it is in; none for a session with no project. */
export interface SessionRef {
  id: string
  project?: Pick<ProjectRef, 'id' | 'dir'>
}

/** What this computer's host works with: the distribution's plugins, and the real one of all else when absent. A demo scripts the sessions' processes (`spawnSession`, `spawnResume`). */
export interface LocalHostDeps {
  /** The distribution's: the coding agents and the accounts at git hosts its modules give, and the settings a session's profile is read from. */
  plugins: Plugins
  spawnSession?: typeof spawnSession
  spawnResume?: typeof spawnResume
  /** Whether a session on the coding agent `driver` (the distribution's first when none is named) can start here, working as `login` at the git host when one is named; one that `publishes` nothing needs no account there. */
  ready?: (dir: string, driver: string | undefined, login?: string, publishes?: boolean, on?: Omit<SessionOn, 'settings'>) => Promise<DriverReadiness>
  /** The account at the git host a session on `profile` works as when it names none: its profile's. */
  loginFor?: (dir: string, profile: string | undefined) => Promise<string | undefined>
  isAlive?: (pid: number) => boolean
  /** This computer's name, as the cards of its sessions say it. */
  host?: string
  /** How long a Stop waits for a session that is starting to name its process. */
  startingMs?: number
  /** Where a session's name is asked as it starts: the naming sessions this process keeps waiting. */
  naming?: Pick<ReadyNaming, 'names' | 'name' | 'prepare'>
  /** How what a deleted session left running is found and stopped: this computer's processes. */
  leftovers?: StopLeftDeps
  /** Whether the project's folder has an `origin` remote, the one every push goes to: its git's. */
  hasOrigin?: (dir: string) => Promise<boolean>
}

/** How long the launcher's check is taken as passing once it passed: see `keptReady`. */
const READY_KEPT_MS = 60_000

/** A session to start. */
export interface SessionToStart {
  /** The project the session is in; none for a session with no project. */
  project?: ProjectRef
  prompt: string
  /** The images the prompt goes with, by the names this computer keeps them under. */
  images?: string[]
  /** The files the prompt goes with, by the names this computer keeps them under. */
  files?: string[]
  options: SessionOptions
  /** The session's short name, as whoever starts it is already asking for it, so the session does not ask again. It is named as it starts when absent. */
  title?: StartName
}

/** What was done to a session from outside its agent, as its log keeps it: the words before "by", and who. */
export interface Act {
  act: string
  by?: By
}

/** This computer's sessions, as whoever starts, steers and reads them has them. */
export type LocalSessions = ReturnType<typeof localHost>

export function localHost(deps: LocalHostDeps) {
  const { plugins } = deps
  const ready = deps.ready ?? ((dir, driver, login, publishes, on) => readyToRun(plugins, dir, driver, { ...(login !== undefined ? { login } : {}), ...(publishes === false ? { publishes } : {}), ...(on !== undefined ? { on: { ...on, settings: plugins.settings } } : {}) }))
  const loginFor = deps.loginFor ?? (async (dir, profile) => profileLoginFor(plugins, dir, await sessionProfile(profile, plugins.settings)))
  const isAlive = deps.isAlive ?? isPidAlive
  const here = deps.host ?? hostname()
  const startingMs = deps.startingMs ?? STARTING_AT_MOST_MS
  // A session with no project is recorded in the projects it has copies of too: a delete or a late fact goes to each.
  const logs = { projects: projectFolders(plugins.settings) }
  /** The naming sessions this process keeps waiting for the sessions it starts, made at the first that is named. */
  let readyNaming: ReadyNaming | undefined
  const naming = (): Pick<ReadyNaming, 'names' | 'name' | 'prepare'> => deps.naming ?? (readyNaming ??= new ReadyNaming({ setup: (repo, driver) => namingSetup(plugins, repo, driver) }))
  const hasOrigin = deps.hasOrigin ?? (async dir => (await originUrl(dir)) !== undefined)

  /**
   * The launcher's check (`check`), a passing one kept {@link READY_KEPT_MS} per place, coding agent
   * and caller: the launcher asks it as it opens and at each change of its picks, and each ask runs
   * the coding agent's CLI twice. A problem is asked again each time, so a fix is seen at once; a
   * Start asks anew whatever the launcher said.
   */
  const passed = new Map<string, { at: number; readiness: Promise<DriverReadiness> }>()
  const keptReady = (dir: string, driver: string | undefined, publishes: boolean): Promise<DriverReadiness> => {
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
  const reachable = async (project: ProjectRef | undefined, options: SessionOptions): Promise<SessionOptions> => {
    if (project === undefined) return options
    // With no module that makes checkouts, a session works in the project's own folder, where nothing goes past a commit.
    if (folderPart(plugins) === undefined) return { ...options, ...(options.publish !== undefined ? { publish: 'commit' } : {}), 'git-branches': { ...options['git-branches'], worksIn: 'folder' } }
    if (options.publish === undefined) return options
    const level = PUBLISH_LEVELS.indexOf(options.publish)
    if (level <= PUBLISH_LEVELS.indexOf('commit')) return options
    if (!(await hasOrigin(project.dir))) return { ...options, publish: 'commit' }
    return level <= PUBLISH_LEVELS.indexOf('branch') || (project.remote !== undefined && (await takesRequests(plugins, project.remote))) ? options : { ...options, publish: 'branch' }
  }
  /** The coding agent a session that names none is on: the distribution's first. */
  const firstAgent = async (): Promise<string | undefined> => (await codingAgents(plugins).catch(() => []))[0]?.id
  /** How this host's sessions are read: each coding agent says how its sessions are picked back up. */
  const reads: SessionReadsDeps = { here, isAlive, agents: () => codingAgents(plugins) }
  /** Whether sessions started here are named: the person's setting, read as each session starts; a store that cannot be read names them. */
  const namesSessions = (): Promise<boolean> => plugins.settings.get(NAME_SESSIONS).catch(() => true)

  /**
   * A session's name, asked as the session is started rather than once its process is up: of a naming
   * session waiting for the project's sessions, it is in about a second after Start. The session is handed
   * a file to find it in, and this host lists the session with it meanwhile (`started-names.ts`). Asked only
   * where the Start brings none of its own and the person names sessions: read here, so a session a
   * schedule starts is named exactly as one a person starts is.
   */
  const nameAsStarted = async (dir: string, prompt: string, driver: string | undefined, title: StartName | undefined): Promise<{ title: StartName | undefined; started: (id: string) => void; failed: () => void }> => {
    const none = { started: () => {}, failed: () => {} }
    // A name the Start brings (a ticket's title) is listed from the first moment, as one asked here is.
    if (title !== undefined) return { title, ...none, ...(title !== false ? { started: (id: string) => nameStarted(id, title) } : {}) }
    if (!(await namesSessions())) return { title: false, ...none }
    const agent = driver ?? (await firstAgent())
    if (agent === undefined || !naming().names(prompt)) return { title: undefined, ...none }
    const stop = new AbortController()
    const name = naming().name(dir, prompt, agent, stop.signal)
    return { title: name, started: id => nameStarted(id, name), failed: () => stop.abort() }
  }

  const working = (dir: string, id: string): Promise<boolean> => workingHere(dir, id, here, isAlive)

  /**
   * The session's card once it names the session's process, or says it ended. A session just started has
   * neither yet, and one a message was just sent to says its last end still ({@link goesOn}): a Stop
   * then waits for it, as long as a session may take to start, rather than being lost while the session goes on.
   */
  const cardOnceUp = async (dir: string, id: string): Promise<SessionCard | undefined> => {
    const deadline = Date.now() + startingMs
    for (;;) {
      const card = await cardOf(dir, id)
      const up = card && (card.status === 'running' ? processOf(card).pid !== undefined : !(await goesOn(dir, id, card, isAlive)))
      if (up || Date.now() >= deadline) return card
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }

  /** `change`, which changes a session from here: a list asked once it is done is read after it, never answered by one being read meanwhile. */
  const thenListedAnew =
    <A extends unknown[], R>(change: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> =>
      change(...args).finally(() => sessionsChangedHere(reads))

  /** A session's events from its start, then each one as it comes: see `events` below. */
  const events = (session: SessionRef, signal: AbortSignal): AsyncIterable<SessionFeedEvent> => sessionEvents(placeOf(session.project), session.id, signal)
  /** A session's log as it stands, waited for at most `within` ms: a session just started has none for a moment. */
  const log = (session: SessionRef, within?: number): Promise<SessionEvent[]> => eventsSoFar(signal => events(session, signal), within)

  return {
    /**
     * What would stop a session started here with these options, asked before the Start: problems do, warnings do not.
     * A Start is near then (the launcher opened, or its picks changed): the naming session that session
     * will take is started now, while the person types, unless one already waits.
     */
    async check({ project, options: given }: Pick<SessionToStart, 'project' | 'options'>): Promise<DriverReadiness> {
      const dir = placeOf(project)
      const driver = (await onProfile(given, plugins.settings, reads.agents))['agent-driver']?.driver
      void (async () => {
        const agent = driver ?? (await firstAgent())
        if (agent !== undefined && (await namesSessions())) await naming().prepare(dir, agent)
      })().catch(() => {})
      return keptReady(dir, driver, !worksInFolder(given))
    },

    /** Start a session, answered as soon as the session has its id: the session goes on on its own. */
    start: thenListedAnew(async ({ project, prompt, images, files, options: picked, title }: SessionToStart): Promise<{ id: string }> => {
      const given = await reachable(project, picked)
      refuse(project, given)
      for (const module of plugins.modules as readonly Partial<SessionPlugin>[]) {
        const refused = module.sessions?.refuse?.(given)
        if (refused !== undefined) throw new Error(refused)
      }
      await refuseAttachments({ images, files })
      const dir = placeOf(project)
      // The sessions home made ready, also when it was removed since OpenAgent started.
      if (project === undefined) await mkdir(join(dir, OPENAGENT_DIR), { recursive: true })
      // A session whose options name no coding agent is on its profile's.
      const options = await withDefaults(await onProfile(given, plugins.settings, reads.agents), dir, reads.agents)
      const driver = options['agent-driver']?.driver
      // A session is refused before it spends a checkout when its coding agent cannot start, the account it works as cannot be used here, or none of the accounts its profile ticks is here.
      const login = options.github?.account ?? (await loginFor(dir, options.profiles?.profile))
      const readiness = await ready(dir, driver, login, !worksInFolder(options), { profile: options.profiles?.profile, caller: callerNow() })
      if (readiness.problems.length > 0) throw new Error(readiness.problems.join(' '))
      const naming = await nameAsStarted(dir, prompt, driver, title)
      const name = nameHandOver(naming.title)
      const started = await detachSession(dir, { prompt, ...attachments({ images, files }), ...(driver !== undefined ? { driver } : {}), ...asked(options), env: { ...picks(options), ...name.env } }, deps.spawnSession ? { spawn: deps.spawnSession } : {}).catch((err: unknown) => {
        naming.failed()
        throw err
      })
      name.started()
      naming.started(started.id)
      return { id: started.id }
    }),

    /**
     * Say one line to a session: a working session takes it between two of its agent's steps, or when its
     * turn ends for a line sent for later; one that has ended goes on with a message or an answer.
     * Refused to a session another computer started ({@link startedElsewhere}), and to one being deleted, once it is.
     */
    steer: thenListedAnew((session: SessionRef, line: InboxLine): Promise<void> =>
      oneAtATime(keyOf(session), async () => {
        if (line.kind === 'message') await refuseAttachments(line)
        const dir = placeOf(session.project)
        const elsewhere = startedElsewhere(processOf(await cardOf(dir, session.id)).host, here)
        if (elsewhere !== undefined) throw new Error(elsewhere)
        const said = await intoInbox(dir, session.id, [line], here, isAlive)
        // One taken back while no process works is queued no more: its log says so, as the session's process would.
        if (said !== 'taken' && line.kind === 'cancel') await noteLine(dir, session.id, { kind: 'unqueued', id: line.id }, logs)
        // No process of the session works: the line waits, and a resume sends it.
        await waitFor(dir, session.id, said === 'taken' ? [] : said === 'idle' ? [line] : said.left, deps.spawnResume)
      }),
    ),

    /**
     * Stop a working session: politely, letting the agent end its turn where it is; with `force`, at once.
     * `by`, who stopped it, goes in its log (`STOPPED_ACT`).
     */
    stop: thenListedAnew(async (session: SessionRef, opts: { force?: boolean; by?: By } = {}): Promise<void> => {
      const card = await cardOnceUp(placeOf(session.project), session.id)
      const { pid, host } = processOf(card)
      if (!card || (card.status === 'running' && pid === undefined)) throw new Error('The session has not started yet.')
      if (card.status !== 'running') throw new Error('The session had already ended.')
      if (host !== here) throw new Error(`This session is on ${host ?? 'another computer'}.`)
      if (pid === undefined || !isAlive(pid)) throw new Error("The session's process had already ended.")
      try {
        // The session's process asks its agent to end the turn where it is, as Esc does in Claude Code.
        process.kill(pid, 'SIGINT')
        // A second signal ends the agent's process tree at once (`session.ts`): of another kind, so the two are never taken for one.
        if (opts.force) process.kill(pid, 'SIGTERM')
      } catch {
        // Gone between the look and the signal.
        throw new Error("The session's process had already ended.")
      }
      // The signal says nothing of who sent it: the session's log does, before the end its process writes.
      await noteOn(placeOf(session.project), session.id, { act: STOPPED_ACT, ...byField(opts.by) }, logs)
    }),

    /** Write in a session's log what was done to it from outside its agent, and by whom (a press on its page: a push, a merge). */
    note: thenListedAnew(async (session: SessionRef, act: Act): Promise<void> => {
      if (!isSessionId(session.id)) throw new Error(`invalid session id: ${session.id}`)
      await noteOn(placeOf(session.project), session.id, act, logs)
    }),

    /**
     * Delete a session that is not working: its checkout, whatever it holds, and its record, so no list
     * has it any more. Its branch and their commits stay: they are git's. A second one, pressed
     * while the first is at work, finds what the first left.
     */
    delete: thenListedAnew((session: SessionRef): Promise<void> =>
      oneAtATime(keyOf(session), async () => {
        if (!isSessionId(session.id)) throw new Error(`invalid session id: ${session.id}`)
        const dir = placeOf(session.project)
        if ((await cardOf(dir, session.id))?.status === 'running') throw new Error('The session is still working. Stop it before deleting it.')
        // What it left running goes with it: the only stop nobody asks for (#2608). A process working
        // in its folder would also hold the folder.
        await stopLeft([{ dir, ...(session.project ? { projectId: session.project.id } : {}) }], session.id, undefined, deps.leftovers)
        await dropFolder(plugins, dir, session.id)
        // Then the record that put the row in the list. A session with none (its checkout was all there
        // was, or a delete stopped half-way) is done once its folder is.
        if (await findSession(dir, session.id).catch(() => undefined)) {
          const removed = await deleteSession(dir, session.id, logs)
          if (!removed.ok) throw new Error(removed.error)
        }
      }),
    ),

    /**
     * Delete the folder of a session no process works on, whatever it holds: its checkout, as {@link delete} does, and the
     * folder its copies of repos are in. Its record stays: it is still listed, and a message goes on with it in a
     * folder made anew, its branch checked out again where the project has it.
     */
    deleteFolder: thenListedAnew((session: SessionRef): Promise<void> =>
      oneAtATime(keyOf(session), async () => {
        if (!isSessionId(session.id)) throw new Error(`invalid session id: ${session.id}`)
        const dir = placeOf(session.project)
        const card = await cardOf(dir, session.id)
        if (card === undefined) throw new Error('that session has no record')
        if (card.status === 'running' || (await lockHolder(dir, session.id, isAlive)) !== undefined) throw new Error('that session is still going')
        await dropFolder(plugins, dir, session.id)
        await rm(sessionFolder(sessionsHome(), session.id), { recursive: true, force: true })
      }),
    ),

    /** Write down on a session's record what a module found out about it once its process was gone: the pull request a press opened, the work a press landed. */
    record: thenListedAnew(async (session: SessionRef, facts: SessionFacts): Promise<void> => {
      const patch = patchOf(facts)
      if (patch === undefined) throw new Error('Nothing of this is kept on a session\'s record.')
      if (!(await patchSession(placeOf(session.project), session.id, patch, logs).catch(() => false))) throw new Error('the record was not updated')
    }),

    /**
     * Name a session as a person calls it, over the name it was given, a working one too: its record keeps the
     * name, which its process neither hears of nor takes back (`byGivenName`).
     */
    rename: thenListedAnew(async (session: SessionRef, name: string): Promise<void> => {
      if (!isSessionId(session.id)) throw new Error(`invalid session id: ${session.id}`)
      if (!(await patchSession(placeOf(session.project), session.id, { name }, logs).catch(() => false))) throw new Error('Could not save the name. If the session has just started, try again in a moment.')
    }),

    /** The sessions in a project, or with no project, newest first: a working session as it stands now. One just started goes by the name asked for it as it started, until its record has one. */
    async list(project?: SessionRef['project'], wanted: SessionsWanted = {}): Promise<SessionSummary[]> {
      return withStartedNames(await listedSessions(placeOf(project), project?.id, wanted, reads))
    },

    /**
     * A session's events from its start, the end-of-replay marker once they are in, then each one as it
     * comes with the message the agent is writing, until `signal` aborts; nothing for a session that is
     * not here. A session that ended is followed still: a resume brings it more.
     */
    events,

    /** A session's events as they are now, waited for at most `within` ms; none for a session that is not here. */
    log,

    /** The questions a session still waits on, in the order asked; none for a session that waits on none, or that is not here. */
    async questions(session: SessionRef): Promise<SessionQuestion[]> {
      return pendingChoices(await log(session)).map(sessionQuestion)
    },

    /**
     * Where a session's live screen answers, on this computer's loopback; none for a session with none: it
     * opened no screen, closed it, or ended. A screen lives while its session has a checkout: a session with
     * none left has no log read for it.
     */
    async screen(session: SessionRef): Promise<string | undefined> {
      const [found] = await listedSessions(placeOf(session.project), session.project?.id, { ids: [session.id] }, reads)
      return found?.checkout === undefined ? undefined : liveScreen(await log(session))
    },

    /** The text a session's log names `name` (`GivenItem.kept`), as it was for the session; none when it is not kept here. */
    kept: (name: string): Promise<string | undefined> => readSkillFile(name),
  }
}

/**
 * Write in a session's log what was done to it from outside its agent (`note`): in the diary of
 * its checkout while it has one, which its process copies onto its record as each leg ends; and on
 * its record too, once it ended, when no process of it will. Never throws: the deed is done.
 */
async function noteOn(dir: string, id: string, act: Act, logs: RecordDeps): Promise<void> {
  await noteLine(dir, id, { kind: 'act', ...act }, logs)
}

async function noteLine(dir: string, id: string, said: { kind: string; [field: string]: unknown }, logs: RecordDeps): Promise<void> {
  const line = { ...said, at: new Date().toISOString() }
  const folder = await ownFolder(dir, id).catch(() => undefined)
  if (folder !== undefined) await appendFile(join(liveDir(folder.path), logDiaryFile(id)), JSON.stringify(line) + '\n').catch(() => {})
  const live = folder !== undefined ? await liveCard(folder.path, id) : undefined
  if (live?.status !== 'running') await appendDiary(dir, id, [line], logs).catch(() => false)
}

/** Whether an ended session is about to work again, its card not saying so yet: another process than the one that ended it has it, or a line waits for one. */
async function goesOn(dir: string, id: string, card: SessionCard, isAlive: (pid: number) => boolean): Promise<boolean> {
  const holder = await lockHolder(dir, id, isAlive)
  if (holder !== undefined && holder !== processOf(card).pid) return true
  const waiting = await readFile(waitingPath(dir, id), 'utf8').catch(() => '')
  try {
    const lines = waiting.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as InboxLine)
    // One queued for later waits for the question's answer, not for a process.
    return promptLines(lines).some(line => !(card.status === 'waiting' && line.kind === 'message' && line.later))
  } catch {
    // A line half written: it is on its way.
    return true
  }
}

/** Whether the session's live card says it is working, on `here`, under a process that is alive. */
async function workingHere(dir: string, id: string, here: string, isAlive: (pid: number) => boolean): Promise<boolean> {
  const card = await liveCard(await checkoutOf(dir, id), id)
  const { pid, host } = processOf(card)
  return card?.status === 'running' && pid !== undefined && host === here && isAlive(pid)
}

/**
 * Put `lines` in the inbox of the session `id` of `dir` while a process of it works on `here`: `taken`
 * once they are there and the process still works; `idle` when none works, and nothing was written.
 * A session that ended while they were on their way left them in an inbox nobody reads: what is there
 * is taken back, `left`, for the caller to have wait for the session's next leg.
 */
async function intoInbox(dir: string, id: string, lines: readonly InboxLine[], here: string, isAlive: (pid: number) => boolean): Promise<'taken' | 'idle' | { left: InboxLine[] }> {
  if (!(await workingHere(dir, id, here, isAlive))) return 'idle'
  const inbox = inboxPath(await checkoutOf(dir, id))
  for (const line of lines) await appendInbox(inbox, line)
  if (await workingHere(dir, id, here, isAlive)) return 'taken'
  return { left: await takeInbox(inbox) }
}

/**
 * Lines for a session no process of which works: they wait, in the order they came, and one resume sends them all, after
 * what waited before them. A process of the session that is ending its turn, or a resume already on its way, takes them
 * first, in that order. One resume each, waiting on the session's lock, went in whatever order the lock let them.
 */
async function waitFor(dir: string, id: string, lines: readonly InboxLine[], spawn: typeof spawnResume | undefined): Promise<void> {
  const waiting = waitingPath(dir, id)
  for (const each of lines) await appendInbox(waiting, each)
  if (promptLines(lines).length > 0) await detachResume(dir, { id, inbox: true }, spawn ? { spawn } : {})
}

/**
 * Hand a message to the session `id` of `dir` while a process of it works on this computer, as a person's
 * Enter does: its agent reads it at its next step, in the turn under way (one the agent cannot take
 * now waits for the turn's end, and goes as the next prompt). With `now`, a command the agent waits
 * on does not hold the message, as with a person's Send now: it goes on in the background. Whether
 * its inbox has it. When none works, nothing is said to the session: what goes on with an ended session is
 * its caller's. A session that ended as the message came never gets it; whatever came with it waits for
 * the session's next leg, as a person's does.
 */
export async function handWhileWorking(dir: string, id: string, message: Extract<InboxLine, { kind: 'message' }> & { id: string }, { now = false, ...deps }: Pick<LocalHostDeps, 'isAlive' | 'host' | 'spawnResume'> & { now?: boolean } = {}): Promise<boolean> {
  const said = await intoInbox(dir, id, [message, ...(now ? [{ kind: 'now' as const }] : [])], deps.host ?? hostname(), deps.isAlive ?? isPidAlive)
  if (said === 'taken') return true
  // A Send now acts on a turn that runs: with none, it is done.
  if (said !== 'idle') await waitFor(dir, id, said.left.filter(line => line.kind !== 'now' && !(line.kind === 'message' && line.id === message.id)), deps.spawnResume)
  return false
}

/**
 * Why a session is not continued from `here`, when `computer`, the one it runs or ran on, is another:
 * its record came through the project's shared records, and is only read. Continued here it would
 * move to this computer under its id, with this computer's logins and none of its conversation.
 */
export function startedElsewhere(computer: string | undefined, here: string = hostname()): string | undefined {
  return computer !== undefined && computer !== here ? `This session is on ${computer}. Continue it there.` : undefined
}

/** What is done to one session one at a time is kept apart by: where it is, and its id. Not its checkout, which it may no longer have. */
function keyOf(session: SessionRef): string {
  return `${placeOf(session.project)}\0${session.id}`
}

/** Where a session of `project` is started and found: the project's folder, or the sessions home for a session with no project. */
function placeOf(project: Pick<ProjectRef, 'dir'> | undefined): string {
  return project?.dir ?? sessionsHome()
}

/** The own folder of a session, which holds its live record: its checkout of the project, the folder in its place of a session that works in the project's own, or a session's folder. */
export async function checkoutOf(dir: string, id: string): Promise<string> {
  const home = await sessionsHomeOf(dir)
  return home !== undefined ? sessionFolder(home, id) : worktreePath(dir, id)
}

/**
 * A deleted session's folder gone, whatever it holds: a session's folder in the sessions home, or the
 * session's checkout of the project, its uncommitted work with it, and its scratch folder (the session is being thrown away;
 * git-branches' Remove worktree would keep a checkout holding any). Its branch and its commits
 * stay: a branch may carry merged work or an open pull request, and that is git's. A folder that is
 * no git worktree is left alone, and the delete refused.
 */
async function dropFolder(plugins: Plugins, dir: string, id: string): Promise<void> {
  const home = await sessionsHomeOf(dir)
  if (home !== undefined) {
    await rm(sessionFolder(home, id), { recursive: true, force: true })
    return
  }
  // One that worked in the project's folder has no checkout: what it did there is the person's now, and stays.
  if (await dropInFolder(dir, id, 'all')) return
  if (await stat(worktreePath(dir, id)).then(found => found.isDirectory(), () => false)) await folderPartFor(plugins, 'This session has a checkout of its own to remove').remove({ dir }, id)
  // Its scratch folder, in its session's folder, whatever still uses it, and whether its checkout went now or before.
  await dropScratch(sessionsHome(), id, 'all')
}

/**
 * What a session's record keeps of the facts a module found out once the session's process was gone: its
 * pull request, and the work landed, the branch's last commit with the commit its work began at,
 * which the record keeps as the session's own tools do. None when the facts hold neither.
 */
function patchOf(facts: SessionFacts): SessionPatch | undefined {
  const pr = facts.github?.pr
  const copyPrs = copyPullRequests(facts.github?.copyPrs)
  const branches = facts['git-branches']
  const landed = branches?.landed !== undefined && branches.baseCommit !== undefined ? { commit: branches.landed, from: branches.baseCommit } : undefined
  const setAside = Array.isArray(branches?.setAside) ? branches.setAside.filter(isCommitId) : undefined
  if (!pr && !landed && !copyPrs && !setAside?.length) return undefined
  return { ...(pr ? { pr: { number: pr.number, url: pr.url } } : {}), ...(landed ? { landed } : {}), ...(copyPrs ? { copyPrs } : {}), ...(setAside?.length ? { setAside } : {}) }
}

/** A session's card as it stands: its live one while it has a checkout, its record's once it has none. */
export async function cardOf(dir: string, id: string): Promise<SessionCard | undefined> {
  return (await liveCard(await checkoutOf(dir, id), id)) ?? (await findSession(dir, id))
}

/** The process a card names, and the computer it is on: any tool's, as a reader of the card finds them. */
export function processOf(card: SessionCard | undefined): { pid?: number; host?: string } {
  const pid = card?.caller?.['pid']
  const host = card?.caller?.['host']
  return { ...(typeof pid === 'number' ? { pid } : {}), ...(typeof host === 'string' ? { host } : {}) }
}

/** Refuse images and files a session cannot be handed, in words for the person ({@link refusedImages}, {@link refusedFiles}): before anything is spent, or said to the session. */
async function refuseAttachments({ images, files }: { images?: unknown; files?: unknown }): Promise<void> {
  const refused = (await refusedImages(images)) ?? (await refusedFiles(files))
  if (refused !== undefined) throw new Error(refused)
}

/**
 * Picks that cannot make a session, refused before anything is spent: what a session with no project
 * has no git for, and names that are not names. The session's process
 * reads its picks off its command line and its environment: only what reads as the thing it names goes there.
 */
function refuse(project: ProjectRef | undefined, options: SessionOptions): void {
  const branches = options['git-branches'] ?? {}
  if (!project && (branches.base !== undefined || branches.branch !== undefined || options.github?.prBase !== undefined || options.skills?.project !== undefined)) {
    throw new Error('A session with no project has no git: no branch to start from or work on, and no project skills.')
  }
  if (branches.worksIn !== undefined && branches.worksIn !== 'folder' && branches.worksIn !== 'branch') throw new Error("A session works in the project's folder or on a branch of its own.")
  if (worksInFolder(options)) {
    if (!project) throw new Error('A session with no project has no project folder to work in.')
    if (branches.branch !== undefined || branches.base !== undefined) throw new Error("A session that works in the project's folder is on the branch the folder has out: it starts from no other.")
    if (options.publish !== undefined && options.publish !== 'commit') throw new Error("A session that works in the project's folder publishes nothing: publishing takes a branch of its own.")
    if (options.skills?.project !== undefined && options.skills.project !== 'all') throw new Error("A session that works in the project's folder has all of the project's skills: leaving some out takes a branch of its own.")
  }
  if (branches.branch !== undefined && branches.base !== undefined) throw new Error('A session given a branch to work on starts from no other.')
  if (options.github?.account !== undefined && !/^\S+$/.test(options.github.account)) throw new Error('An account is named by its login.')
  const account = options['agent-driver']?.account
  if (account !== undefined && account !== AUTOMATIC_ACCOUNT && (typeof account !== 'string' || !/^[^\0-\x1f]+$/.test(account))) throw new Error("A coding agent's account is named by its name.")
  const profile = options.profiles?.profile
  if (profile !== undefined && !isProfileId(profile)) throw new Error('An agent profile is named by its id.')
  const kept = options.skills?.project
  if (kept !== undefined && kept !== 'all' && kept !== 'none' && !kept.every(isSkillName)) throw new Error('Skills are named by their names.')
  const installed = options.skills?.installed
  if (installed !== undefined && !Object.entries(installed).every(([name, on]) => isSkillName(name) && typeof on === 'boolean')) throw new Error('Installed skills are named by their names, each on or off.')
  if (options.plugins?.without?.every(name => MODULE_NAME.test(name)) === false) throw new Error('Plugins are named by their names.')
}

/** What the session's own process is asked on its command line (`runArgs`). */
function asked(options: SessionOptions): Omit<SessionRequest, 'prompt'> {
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
    ...(branches.repos !== undefined ? { repos: branches.repos } : {}),
    ...(branches.projects !== undefined && branches.projects.length > 0 ? { projects: branches.projects } : {}),
    ...(options.github?.prBase !== undefined ? { prBase: options.github.prBase } : {}),
  }
}

/** The picks the session's own process reads off its environment: the coding agent's account it starts on, the account it works as, its profile, the plugins it goes without, the project's skills it gets and the installed ones. */
function picks(options: SessionOptions): Record<string, string> {
  const profile = options.profiles?.profile
  const without = options.plugins?.without
  const project = options.skills?.project
  const installed = options.skills?.installed
  const account = options['agent-driver']?.account
  return {
    // On a computer shared by a team, who the session is for: the session keeps it on its record.
    ...callerEnv(options.caller),
    ...(account !== undefined ? { [ACCOUNT_ENV]: account } : {}),
    ...(options.github?.account !== undefined ? { [GIT_ACCOUNT_ENV]: options.github.account } : {}),
    ...(profile !== undefined ? { [PROFILE_ENV]: profile } : {}),
    // Set, even to nothing: a session that goes without none of them, where its profile leaves some out.
    ...(without !== undefined ? { [PLUGINS_WITHOUT_ENV]: without.join(',') } : {}),
    ...(project !== undefined ? { [PROJECT_SKILLS_ENV]: project === 'all' || project === 'none' ? project : project.join(',') } : {}),
    ...(installed !== undefined && Object.keys(installed).length > 0 ? { [INSTALLED_SKILLS_ENV]: installedSkillsWords(installed) } : {}),
  }
}



/**
 * The session's options with its coding agent's part whole: what they pick over its profile's, or
 * Default's where they name no profile. The session's own process takes the rest from the profile. A
 * store that cannot be read has no profile.
 */
async function onProfile(options: SessionOptions, settings: Settings, agents: () => Promise<readonly CodingAgent[]>): Promise<SessionOptions> {
  const saved = await settings.get(PROFILES).catch((): Profile[] => [])
  const own = options['agent-driver'] ?? {}
  const held = profileOptions(saved, options.profiles?.profile)['agent-driver'] ?? {}
  // Neither names an agent: it is on this computer's first, and on what the profile has that one start on.
  const first = own.driver === undefined && held.driver === undefined && held.agents !== undefined ? (await agents().catch((): CodingAgent[] => []))[0]?.id : undefined
  const agent = agentOver(own, held, first)
  return Object.keys(agent).length > 0 ? { ...options, 'agent-driver': agent } : options
}

/**
 * The session's options with the model and the effort it is on where they name none (`starts-on.ts`): the
 * ones the launcher shows.
 */
async function withDefaults(options: SessionOptions, dir: string, agents: () => Promise<readonly CodingAgent[]>): Promise<SessionOptions> {
  const asked = options['agent-driver'] ?? {}
  if (asked.model !== undefined && asked.effort !== undefined) return options
  const offered = await agents().catch((): CodingAgent[] => [])
  const agent = asked.driver === undefined ? offered[0] : offered.find(one => one.id === asked.driver)
  return agent ? { ...options, 'agent-driver': { ...asked, ...(await startsOn(agent, asked, dir)) } } : options
}
