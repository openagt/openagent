import type { SessionProject, SessionRepo } from '../folder/branches-options.js'
import { projectId, type Plugins, type ProjectRef } from '@openagt/plugins'
import { projectNameOf, repositoryAddress, errorMessage, type GitRunner } from '@openagt/git'
import { sessionsHomeOf } from '@openagt/local-data'
import type { ContextPick, SessionOptions } from '../session-options.js'
import type { SessionFacts } from '../session-summary.js'
import { type TeamCaller, personOf } from '@openagt/team'
import { startingContext } from '../context-cap.js'
import { findSession, readDiary } from '../record-store.js'
import { appendInbox, attachments, attachmentsOf, promptLines, takeInbox, continuationPrompt, type PromptLine } from '@openagt/agent-driver'
import { byField, byOf, type By } from '../by.js'
import { sessionIdFrom, type SessionCard, type CardStatus } from '../record.js'
import { givenAccount, givenAgent, givenContext, givenRepos, type AgentPick } from './given.js'
import { folderPart, folderPartFor } from './folder-part.js'
import { sessionProcess, type Leg, type SessionDeps } from './leg.js'
import { runPipeline } from './pipeline.js'
import { stepsOf } from './steps.js'
import type { SessionContext, SessionInput, SessionPlugin } from '../plugin.js'
import { earlierPrs, lasting, markOptions, markerCard, NO_PUBLISH, projectFolders, runnerMark, type RunnerMark } from './records.js'
import { isPublish, type Publish } from '../on-git-host.js'
import type { InstalledSkillsPick, ProjectSkillsPick } from './profile.js'
import { waitingPath, withSessionLock } from './session-lock.js'
import { askName, namesNoWork, type AskedName } from './title.js'
import { detailOf, effortOf, modelOf } from './agent-provider-session.js'
import { parkForRestart, pausable } from './restart.js'

/**
 * One session (#1774): one list of steps (`steps.ts`): the place it works in, the
 * agent's session with the prompt once and the agent's own loop to the end (`session.ts`), then
 * where the work went read back, the record saved and the copy reclaimed. The plugins on for
 * the session have steps of their own in it (`SessionPlugin`): its skills linked, ask's question, the person told at its end. A
 * step that prepares the session and fails ends it failed, recorded with what went wrong; the steps that
 * finish it run whatever its end. This process records the session and reclaims
 * the copy when the agent stops; a session that dies is caught by the sweep, which a scheduler
 * runs on every tick.
 *
 * The session keeps the session's live record itself, the card and the diary under `.openagent/`
 * in the copy, in the session record's shape; this process adds its mark, the pid and the host,
 * and copies the two files onto the branch unchanged when the session ends. When the last turn ended
 * on a question and nothing waited in its inbox, the session ends `waiting`, keeps its copy, and
 * the answer resumes it (`resumeSession`): the same session, the same record, continued.
 *
 * SIGINT or SIGTERM to this process stops the session: before its agent starts, the steps still to
 * prepare it are skipped; once it has, the agent is asked to end its turn where it is, and its
 * conversation keeps everything up to there. The session is recorded `stopped`, and the copy is
 * reclaimed when its branch holds all of it. A second signal ends the agent's process tree at once.
 * That is what a dashboard's Stop sends, the pid being on the live card. A message to a stopped session
 * continues it, as one to any ended session does.
 *
 * One-shot: `agent-runner run <prompt>` runs on its own. A scheduler's tick spawns the same thing
 * with the marker already written and the id chosen.
 *
 * The pull request a session's branch has on GitHub is read back; a project that is not there records none.
 *
 * A session may be started from a branch other than origin's default (`run --base <ref>`), and with
 * its pull request going into one (`run --pr-base <branch>`); both are on its record for its whole
 * life.
 *
 * A session started in the sessions home has no project: it works in a folder of its own there
 * (`../folder/session-folders.ts`), with no branch, no pull request and nothing to reclaim, and its record is
 * kept with the other sessions'.
 */

/**
 * What a session is asked: its prompt, and how far and from where it takes its work. The same whether
 * the session goes on in this process, in a process spawned for it (`runner.ts`), or detached.
 */
export interface SessionRequest {
  /** What the agent is told, usually a slash command. */
  prompt: string
  /** The model the session starts on (`run --model`); the agent provider's own default when absent. */
  model?: string
  /** How hard that model may think (`run --effort`); the agent provider's own default when absent. */
  effort?: string
  /** How much conversation the session holds before its agent compacts it (`run --context`), kept on its mark for every leg; the default cap when absent. */
  context?: ContextPick
  /** How far the agent publishes when it finishes (`run --publish`); absent, only what the prompt itself asks. */
  publish?: Publish
  /** A text handed to the agent with the prompt, after it (`run --attach`), such as what a scheduler's check found: the record keeps it apart from the prompt, which stays the session's name. */
  attached?: string
  /** The one task a bare command is started for, when whoever starts it knows (`run --task`), such as the queue entry the scheduler hands `/work-queue`: the session is named after it as it starts. The agent is told nothing of it here. */
  task?: string
  /** What a bare command works on, all of it, when whoever starts it knows (`run --item`, once each), such as the tickets the scheduler hands `/plan-tickets`: the session is named after the command and them as it starts. The agent is told nothing of them here. */
  items?: string[]
  /** The images the prompt goes with, by their names in this computer's image store (`run --image`): the agent looks at them with it. */
  images?: string[]
  /** The files the prompt goes with, by their names in this computer's file store (`run --file`): the agent is told where each is. */
  files?: string[]
  /** The branch the session's fresh branch starts from (`run --base`); origin's default branch when absent. */
  base?: string
  /** The session works in the project's own folder (`run --in-folder`), on the branch it has out; in a copy and on a branch of its own when absent. */
  inFolder?: true
  /** The branch the session's pull request goes into (`run --pr-base`); the repository's default branch when absent. */
  prBase?: string
  /** The branch to work on (`run --branch`), one that exists, such as a person's pull request's; a fresh `agent-<id>` when absent. */
  branch?: string
  /** What the session is started for (`run --for`), kept on its mark: a thread on the git host, by its address. */
  for?: string
  /** The automation that starts it (`run --automation`): its log says the scheduler started it. */
  automation?: string
  /** Whose words on the git host called for it (`run --called-by`), by their username: its log says the scheduler started it for them. */
  calledBy?: string
  /** The automation that started it on its own, nobody asking (`run --automation <name> --scheduled`), kept on its mark: the session is the scheduler's (`Lasting.scheduled`). */
  scheduled?: string
  /** The agent's account that started it, no person asking (`run --called-by <login> --by-agent`), kept on its mark (`Lasting.startedBy`). */
  startedBy?: string
  /** The repos a session has as context (`run --repos`), each copied into its folder; kept on its mark. */
  repos?: SessionRepo[]
  /** The person's projects the session may bring in itself (`run --projects`), by name and folder; kept on its mark. */
  projects?: SessionProject[]
}

/** What the profile a session is on brings each of its legs. */
interface OnProfile {
  /** The profile's session options, as it stands at this leg: the ones the session's record keeps go over them. None when absent. */
  profileOptions?: SessionOptions
}

export interface RunSessionOptions extends SessionRequest, SessionDeps, OnProfile {
  /**
   * The session's name, already being asked for by whoever starts the session, from before it could make
   * this session's driver ({@link namedAtStart}); asked for here as the session begins when absent.
   */
  naming?: AskedName
  /** The session's id; minted from the start time when absent. */
  id?: string
  /**
   * When the session was asked for, ISO: the start its record holds. A scheduler asks, then marks and
   * spawns, and the seconds between belong to the session: its marker and its record name one start.
   * This process's clock when absent.
   */
  startedAt?: string
  /** Whether the session's marker is already on the branch: a scheduler's tick writes it before it spawns. A person's session marks itself. */
  marked?: boolean
  /**
   * The account asked for at the git host: the session's pick, or its profile's; the account sessions
   * use when absent. The session's record keeps the one it works as, as its git host's module says.
   */
  gitAccount?: string
  /** The profile the session is on, by its id (`OPENAGENT_PROFILE`), kept on its mark; Default when absent. */
  profile?: string
  /** The session's picks, kept on its mark (`profile.ts` SessionPicks): the enabled plugins it goes without, which of the project's own skills stay in its copy, which installed skills it gets. */
  pluginsWithout?: string[]
  projectSkills?: ProjectSkillsPick
  installedSkills?: InstalledSkillsPick
  /** On a computer shared by a team, who the session is for, kept on its mark: every leg takes their logins, and the shared ones. */
  startedFor?: TeamCaller
}

/** How a session went, as its command answers it. */
export interface SessionResult {
  id: string
  status: Exclude<CardStatus, 'running'>
  branch?: string
  pr?: { number: number; url: string }
  cost?: number
  /** Whether the copy went once the remote had its branch, or stayed and why. */
  copy: { reclaimed: true } | { reclaimed: false; reason: string }
  detail?: string
}

/**
 * Whether a session is named the moment it starts: not a session another tool marked, whose marker may
 * carry its name, nor one whose prompt says nothing of the work (a bare command, images alone),
 * named from its report (`title.ts`); and not when the person turned naming off
 * (`OPENAGENT_NAME_SESSION=0`).
 */
export function namedAtStart(opts: { prompt: string; marked?: boolean }): boolean {
  return process.env.OPENAGENT_NAME_SESSION !== '0' && !opts.marked && !namesNoWork(opts.prompt)
}

export async function runSession(repo: string, opts: RunSessionOptions): Promise<SessionResult> {
  const here = sessionProcess(opts)
  const startedAt = opts.startedAt ?? here.clock()
  const id = opts.id ?? sessionIdFrom(startedAt)
  // The context it starts with is kept whatever was picked: a record with none is a session from before sessions were capped. An agent that takes no cap holds its model's full window.
  // With no module that makes copies, it works in the project's own folder, where nothing goes past a commit.
  const copies = folderPart(opts.plugins) !== undefined || (await sessionsHomeOf(repo)) !== undefined
  const lasts = lasting(copies ? opts : { ...opts, inFolder: true, ...(opts.publish !== undefined ? { publish: 'commit' } : {}) })
  const mark: RunnerMark = { host: here.host, pid: here.pid, ...lasts, context: opts.driver.fullWindowOnly ? 'full' : startingContext(lasts.context) }

  return withSessionLock(repo, id, here, async () => {
    // A person's session marks itself once it works as its accounts (`steps.ts`);
    // a scheduler's session was marked before it was spawned. The marker never writes `.git/config`, so
    // the agent's own git is never locked out by it. The session's record waits on it, so it lands after.
    const card = markerCard({ id, startedAt, prompt: opts.prompt, driver: opts.driver.id, ...modelOf(opts.model), mark })

    // The session's short name is asked for first of all, beside the copy and the agent's start
    // rather than after them: the name is the first thing a person watching the session waits on, and
    // asking takes seconds of its own (`title.ts`). Earlier still when whoever starts the session asked
    // already (`runProject`, before the git host's account is read), and only for a session that is
    // named at start ({@link namedAtStart}).
    const named = opts.naming ?? (namedAtStart(opts) ? askName(opts.driver, opts.prompt, opts.model) : undefined)

    return runLeg(
      {
        repo,
        id,
        here,
        driver: opts.driver,
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
        prompt: opts.prompt,
        // The session's first prompt is from the automation that started it, else from the person it was started for.
        ...byField(opts.automation !== undefined ? scheduled(opts.automation, opts.calledBy) : opts.startedFor !== undefined ? personOf(opts.startedFor) : undefined),
        ...(opts.attached !== undefined ? { attached: opts.attached } : {}),
        ...(opts.task !== undefined ? { task: opts.task } : {}),
        ...(opts.items !== undefined ? { items: opts.items } : {}),
        ...attachments(opts),
        ...(opts.marked ? { marked: true } : {}),
        ...(named ? { named } : {}),
        mark,
        card,
      },
      { plugins: opts.plugins, facts: {}, ...(opts.branch !== undefined ? { branch: opts.branch } : {}), ...(opts.profileOptions ? { profile: opts.profileOptions } : {}) },
    )
  })
}

export interface ResumeOptions extends SessionDeps, OnProfile {
  /** The session to continue: one that ended `waiting`, or any ended session whose session the driver can resume. */
  id: string
  /** The user's words to the agent; or, with `answer`, absent. */
  text?: string
  /** The images the words go with, by their names in this computer's image store. */
  images?: string[]
  /** The files the words go with, by their names in this computer's file store. */
  files?: string[]
  /** The chosen label or labels, answering the question the session's last turn asked. */
  answer?: string
  /** How far the session takes its work from here on: a level, or `null` for none; the level its record names when absent. */
  publish?: Publish | null
  /** On a computer shared by a team, whom the session is for, in their role as it stands now; as its record has them when absent. */
  startedFor?: TeamCaller
  /** The automation that resumes the session, kept on its mark with the time: it counts the session as its own from then on. */
  automation?: string
  /** The plugin whose skill gives that automation, kept with it: the leg goes with it, switched on where the session is or not (#2770). */
  plugin?: string
  /** Who the text or the answer is from: a person, or OpenAgent itself; the scheduler, for a resume its automation asks for. */
  by?: By
  /** Whose words on the git host the automation resumes it for (`run --resume --called-by`), by their username. */
  calledBy?: string
  /** The model the session goes on with from this leg on (`run --resume --model`), at its own default effort unless one is given; the record's own when absent. */
  model?: string
  /** How hard the model may think from this leg on (`run --resume --effort`); the record's own when absent, or the model's default when a model is given. */
  effort?: string
  /** The agent provider's account the session goes on on from this leg's first prompt, by its name, where it may use it; the one it was on when absent. */
  account?: string
  /** The repos the message gives the session, by their folders: named beside the ones its record names, and copied as its modules start the leg. */
  repos?: string[]
  /** How much conversation the session holds from here on, as the message gives it (the session box's Context); the one its record keeps when absent. */
  context?: ContextPick
  /** It goes on with what was said to it while no process of it worked ({@link waitingPath}), in order: the first as its text or answer, the rest after it. */
  inbox?: true
}

/**
 * What was said to the session `id` while no process of it worked, taken, in the order it came; none when nothing waits.
 * A session waiting on its question takes its answer first: a message queued for later is no answer to it, and while
 * no answer waits, the queued ones wait on, untaken.
 */
async function waitingLines(repo: string, id: string, asking: boolean): Promise<[PromptLine, ...PromptLine[]] | undefined> {
  const path = waitingPath(repo, id)
  const lines = promptLines(await takeInbox(path))
  const answers = asking ? lines.filter(line => line.kind === 'answer' || !line.later) : lines
  if (answers.length === 0) {
    for (const line of lines) await appendInbox(path, line)
    return undefined
  }
  const ordered = asking ? [...answers, ...lines.filter(line => !answers.includes(line))] : lines
  return ordered as [PromptLine, ...PromptLine[]]
}

/** The Context a line gives the session from it on, as a resume is given it. */
function contextOf(line: PromptLine): Pick<ResumeOptions, 'context'> {
  const context = givenContext(line)
  return context !== undefined ? { context } : {}
}

/** The model and the effort a line gives the session from it on, as a resume is given them. */
function agentOf(line: PromptLine): Pick<ResumeOptions, 'model' | 'effort'> {
  return givenAgent(line) ?? {}
}

/** The agent provider's account a line moves the session to, as a resume is given it. */
function accountOf(line: PromptLine): Pick<ResumeOptions, 'account'> {
  const account = givenAccount(line)
  return account !== undefined ? { account } : {}
}

/** The level a line takes the session to from it on, as a resume is given it. */
function publishOf(line: PromptLine): Pick<ResumeOptions, 'publish'> {
  if (line.kind !== 'message' || line.publish === undefined) return {}
  if (line.publish === NO_PUBLISH) return { publish: null }
  return isPublish(line.publish) ? { publish: line.publish } : {}
}

/**
 * Continue an ended session: the same id, the same record, the same branch. The copy is the one
 * the session kept, or a new one attached to its branch; a branch that went with the copy, for
 * holding nothing, starts again from the base the record names, or origin's default branch. The session resumes by the id the
 * record carries; the diary goes on from where it stopped. A conversation the agent provider no
 * longer has, or a record that names none, is not the end of the session: it goes on in a fresh one,
 * whose agent reads the session's record first (`afresh`). The prompt is the user's text, or the
 * continuation of the question the session ended on with the given answer. The sentence of the publish
 * level the record keeps, or of the one the resume gives the session from here on, is said after it. A session whose work was landed, its branch gone
 * with that, is no longer recorded as landed once it is on a branch made again: what it does from
 * here is not.
 */
export async function resumeSession(repo: string, opts: ResumeOptions): Promise<SessionResult> {
  const here = sessionProcess(opts)
  // Another process of this session, the one that ended it and still records and reclaims, or a
  // resume started just before this one, goes first: this one waits, then reads the session as that
  // one left it.
  return withSessionLock(repo, opts.id, here, async () => {
    const card = await findSession(repo, opts.id, here.logs)
    if (!card) throw new Error(`no session ${opts.id}`)
    // Every process of this session is gone by now, so a record still saying running is one whose
    // process died before it could end it: the sweep's to close first.
    if (card.status === 'running') throw new Error(`session ${opts.id} is still recorded running`)
    const previous = runnerMark(card)
    if (!previous) throw new Error(`session ${opts.id} is not this tool's`)
    // A session paused for a restart goes on as it was: still the automation's it was, if one resumed it.
    const resumed = opts.automation !== undefined ? { by: opts.automation, at: here.clock(), ...(opts.plugin !== undefined ? { plugin: opts.plugin } : {}) } : card.status === 'paused' ? previous.resumed : undefined
    const diary = (await readDiary(repo, opts.id, here.logs)) ?? []
    const agentProviderSessionId = typeof card.caller?.['agentProviderSessionId'] === 'string' ? (card.caller['agentProviderSessionId'] as string) : undefined
    // What waited for the session: a process before this one took it, or it goes on with it.
    let queued: PromptLine[] = []
    if (opts.inbox) {
      const waiting = await waitingLines(repo, opts.id, card.status === 'waiting')
      if (waiting === undefined) return { id: opts.id, status: card.status as SessionResult['status'], copy: { reclaimed: false, reason: 'nothing waited for it' } }
      const [first, ...rest] = waiting
      queued = rest
      opts = { ...opts, ...(first.kind === 'answer' ? { answer: first.answer } : { text: first.text, ...attachmentsOf(first), ...(givenRepos(first).length > 0 ? { repos: givenRepos(first) } : {}) }), ...contextOf(first), ...agentOf(first), ...accountOf(first), ...publishOf(first), ...byField(byOf(first.by)) }
    }

    // A resume its automation asks for is the scheduler's.
    if (opts.by === undefined && opts.automation !== undefined) opts = { ...opts, by: scheduled(opts.automation, opts.calledBy) }

    let prompt: string
    let resume: SessionInput
    if (opts.answer !== undefined) {
      const question = [...diary].reverse().find(line => line.kind === 'question')
      const title = typeof question?.['title'] === 'string' ? (question['title'] as string) : 'your question'
      prompt = continuationPrompt(title, opts.answer)
      resume = { answer: opts.answer, ...byField(opts.by) }
    } else if (opts.text !== undefined && (opts.text !== '' || Object.keys(attachments(opts)).length > 0)) {
      // A session stopped before its agent took its own prompt never had it: it goes first, the words after it. One paused
      // then has it waiting first, as it was given (`parkForRestart`): it goes alone.
      const untaken = card.intent && card.status !== 'paused' && !diary.some(line => line.kind === 'start')
      prompt = untaken ? `${card.intent}\n\n${opts.text}` : opts.text
      resume = { text: opts.text, ...attachments(opts), ...byField(opts.by) }
    } else {
      throw new Error('a text, images or files, or an answer is needed to resume a session')
    }

    // The level its record names, or the one this resume gives it from here on.
    const { publish: recorded, repos: had, ...lasts } = lasting(previous)
    const publish = opts.publish === undefined ? recorded : (opts.publish ?? undefined)
    // The repos the message gives the session join the ones it has: they are copied as the leg starts, and the agent is told where.
    const given = opts.repos !== undefined && opts.repos.length > 0 ? await folderPartFor(opts.plugins, 'The message gives the session repos').nameRepos(opts.repos, { id: opts.id, repos: had ?? [] }) : []
    const repos = [...(had ?? []), ...given]
    // The person's role as it stands now, and the Context the message gives the session from here on, each over the one its record keeps.
    // The model and the effort it goes on with: the ones its record says it ran on. The ones this resume picks are its first prompt's, taken
    // as a message's are (`session.ts`): checked against its agent provider's models, and kept on its record.
    const { model, effort } = card
    const pick: AgentPick | undefined = opts.model !== undefined || opts.effort !== undefined ? { ...modelOf(opts.model), ...effortOf(opts.effort) } : undefined
    const mark: RunnerMark = { host: here.host, pid: here.pid, ...lasts, ...(opts.startedFor !== undefined ? { startedFor: opts.startedFor } : {}), ...(opts.context !== undefined ? { context: opts.context } : {}), ...(repos.length > 0 ? { repos } : {}), ...(publish !== undefined ? { publish } : {}), ...(resumed !== undefined ? { resumed } : {}) }

    return runLeg(
      {
        repo,
        id: opts.id,
        here,
        driver: opts.driver,
        ...(model !== undefined ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(pick !== undefined ? { pick } : {}),
        ...(opts.account !== undefined ? { account: opts.account } : {}),
        prompt,
        ...byField(opts.by),
        ...(queued.length > 0 ? { queued } : {}),
        ...attachments(resume),
        earlier: { diary, ...(agentProviderSessionId !== undefined ? { agentProviderSessionId } : {}) },
        mark,
        card,
      },
      { plugins: opts.plugins, resume, facts: recordedFacts(card, previous), ...(opts.profileOptions ? { profile: opts.profileOptions } : {}) },
    )
  })
}

/**
 * The session's own prompt, from whoever gave it, when its record says its agent never took it: a session
 * paused before its first turn goes on with it as the session would have begun, not as a turn going
 * on. None when the agent took it, or the leg recorded nothing.
 */
function untakenPrompt(leg: Leg): PromptLine | undefined {
  // The earlier legs' lines come first on the record: a message that continues a session is untaken when none of this leg's says it began.
  if (leg.recorded === undefined || leg.recorded.diary.slice(leg.earlier?.diary.length ?? 0).some(line => line.kind === 'start')) return undefined
  return { kind: 'message', text: leg.prompt, ...attachments(leg), ...byField(leg.by) }
}

/** The automation `automation` as who did something to a session, for `calledBy`'s words when someone's called for it. */
function scheduled(automation: string, calledBy: string | undefined): By {
  return { openagent: 'scheduler', automation, ...(calledBy !== undefined ? { for: calledBy } : {}) }
}

/** What the session's record keeps of what its modules found out: where a resume starts from. */
function recordedFacts(card: SessionCard, mark: RunnerMark): SessionFacts {
  const earlier = earlierPrs(card)
  const branches = { ...(card.branch !== undefined ? { branch: card.branch } : {}), ...(mark.baseCommit !== undefined ? { baseCommit: mark.baseCommit } : {}) }
  const github = { ...(card.pr ? { pr: { number: card.pr.number, url: card.pr.url } } : {}), ...(earlier.length > 0 ? { earlierPrs: earlier } : {}) }
  return { ...(Object.keys(branches).length > 0 ? { 'git-branches': branches } : {}), ...(Object.keys(github).length > 0 ? { github } : {}) }
}

/**
 * The session's options, one slice per module, as the session was asked them and its record keeps them,
 * over its profile's, slice by slice: within a module's slice, what the session was asked wins, and the
 * profile gives the rest (the plugins it goes without, the project's skills it gets, its accounts).
 */
function optionsOf(mark: RunnerMark, branch: string | undefined, profile: SessionOptions = {}): SessionOptions {
  const options = overProfile(markOptions(mark), profile)
  return branch !== undefined ? { ...options, 'git-branches': { ...options['git-branches'], branch } } : options
}

/**
 * The options of a leg an automation resumed, with the plugin whose skill gives the automation: the
 * leg goes with it where the session is, switched on there or not. The reply automation of the project a session
 * of another project opened a pull request in wakes it in its own project, which may have GitHub
 * replies off: the leg still gets the plugin's skill and its owed list, to clear what it answers (#2770).
 */
export function withPlugin(options: SessionOptions, plugin: string | undefined): SessionOptions {
  if (plugin === undefined) return options
  return { ...options, plugins: { ...options.plugins, with: [...(options.plugins?.with ?? []), plugin] } }
}

/** `asked` over `profile`, one level deep: a slice both have is the profile's with the asked fields over it. */
function overProfile(asked: SessionOptions, profile: SessionOptions): SessionOptions {
  const merged: Record<string, unknown> = { ...profile, ...asked }
  for (const [module, slice] of Object.entries(profile)) {
    const own: unknown = (asked as Record<string, unknown>)[module]
    if (isSlice(slice) && isSlice(own)) merged[module] = { ...slice, ...own }
  }
  return merged as SessionOptions
}

function isSlice(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The project a session in `dir` is in, as a module is handed it; none for a session in the sessions home, which has no project. */
export async function projectOf(dir: string, git: GitRunner): Promise<ProjectRef | undefined> {
  if ((await sessionsHomeOf(dir)) !== undefined) return undefined
  const remote = await repositoryAddress(dir, git)
  return { id: projectId(dir), name: await projectNameOf(dir, git), dir, ...(remote !== undefined ? { remote } : {}) }
}

/** What a leg starts from beside what its steps share: the session's modules, and what the session brings them. */
interface LegStart {
  plugins: Plugins
  /** What a resume brings; none for a fresh session. */
  resume?: SessionInput
  /** What the session's modules found out on its earlier legs. */
  facts: SessionFacts
  /** The branch a fresh session was told to work on (`run --branch`). */
  branch?: string
  /** The session options of the profile the session is on, as it stands at this leg. */
  profile?: SessionOptions
}

/**
 * A leg of the session, through its steps in their order (`steps.ts`). A signal stops the session:
 * the first asks the agent to end its turn where it is, as Esc does in Claude Code, and the driver
 * ends its process tree only when it cannot ask or the agent does not stop; a second one ends the
 * tree at once. The handlers stay until this process is done, so a signal that comes while the session
 * records and reclaims never kills it halfway through a write. A finishing step that fails is said
 * on the log, and the others go on.
 */
async function runLeg(given: Omit<Leg, 'killed'>, start: LegStart): Promise<SessionResult> {
  const stop = new AbortController()
  const kill = new AbortController()
  const leg: Leg = { ...given, killed: kill.signal }
  const onSignal = (): void => (stop.signal.aborted ? kill : stop).abort()
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  // OpenAgent stopping to start again pauses the leg (`restart.ts`): its stop, aborted for a restart.
  const unpause = pausable(stop)
  try {
    const { plugins } = start
    // A session is recorded in the other projects it has copies of too, the ones on this computer's list: a session with no project, or a session of a project.
    leg.here.logs = { projects: projectFolders(plugins.settings), ...leg.here.logs }
    const project = await projectOf(leg.repo, leg.here.git)
    const options = withPlugin(optionsOf(leg.mark, start.branch, start.profile), leg.mark.resumed?.plugin)
    const ctx: SessionContext = {
      id: leg.id,
      ...(project ? { project } : {}),
      // The session's first prompt, also on a resume: what continues it is the agent's (`leg.prompt`).
      prompt: leg.card.intent ?? leg.prompt,
      ...(leg.mark.for !== undefined ? { for: leg.mark.for } : {}),
      options,
      agent: leg.driver,
      ...(start.resume ? { resume: start.resume } : {}),
      repos: [],
      projects: [],
      context: [],
      env: {},
      facts: start.facts,
      signal: stop.signal,
      settings: plugins.settings,
      plugins,
    }
    const on = (await plugins.on<SessionPlugin>(project, options)).map(module => ({ module, package: plugins.packageOf(module.name) }))
    const { outcome, errors } = await runPipeline(stepsOf(leg, on), ctx)
    for (const { step, error } of errors) leg.here.log(`[agent-runner] could not ${step.name}: ${errorMessage(error)}`)
    // Paused: what its agent had not read waits for it, after the line that says OpenAgent restarted and what that cut off;
    // after the session's own prompt instead, when its agent never took it. Paused before its session began, the leg sent nothing it was given.
    if (outcome.status === 'paused') await parkForRestart(leg.repo, leg.id, leg.unread ?? leg.queued ?? [], leg.cutOff ?? [], untakenPrompt(leg))
    const { branch, reclaimed } = ctx.facts['git-branches'] ?? {}
    const pr = ctx.facts.github?.pr
    const cost = leg.recorded?.card.cost
    const detail = detailOf(outcome)
    return {
      id: leg.id,
      status: outcome.status,
      ...(branch !== undefined ? { branch } : {}),
      ...(pr ? { pr } : {}),
      ...(cost !== undefined ? { cost } : {}),
      copy: reclaimed === undefined ? { reclaimed: false, reason: 'no copy' } : reclaimed.reclaimed ? { reclaimed: true } : { reclaimed: false, reason: reclaimed.reason },
      ...(detail !== undefined ? { detail } : {}),
    }
  } finally {
    unpause()
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    // The session's environment was this process's for the leg alone.
    leg.leaveEnvironment?.()
  }
}
