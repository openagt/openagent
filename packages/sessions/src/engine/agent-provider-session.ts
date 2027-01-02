import { AgentExitError, ConversationGoneError, appendInbox, attachments, attachmentsOf, promptLines, promptOf, takeInbox, type DriverModel, FOR_RESTART, type ToldPart, type DriverPromptOptions, type AgentProviderSession, type DriverTurn, type InboxLine, type LogEndStatus, type PromptLine, type Question } from '@openagt/agent-driver'
import type { SessionRepo } from '../folder/branches-options.js'
import { sessionFolder } from '../folder/session-folders.js'
import { byField, byOf, isOpenAgent, type By } from '../by.js'
import { givenAccount, givenAgent, givenContext, givenRepos, pickedFrom, type AgentPick } from './given.js'
import { waitingPath } from './session-lock.js'
import { watch } from 'node:fs'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import type { ContextPick } from '../session-options.js'
import { capWords, contextCapOf } from '../context-cap.js'
import { errorMessage } from '@openagt/git'
import type { SessionAsking, SessionOutcome, SessionFolder } from '../plugin.js'
import type { Leg } from './leg.js'
import { inboxPath } from './live-card.js'
import { publishChange } from './records.js'
import type { Publish } from '../on-git-host.js'
import { namesNoWork, itemsToName, nameFor, type NamedFrom } from './title.js'
import { Told } from './told.js'
import { fromLine } from './who.js'

/**
 * The agent provider's session: its turns from the first prompt this process sends to the end of the last
 * one it owes the agent. No system prompt and no gates: the command's skill file is the whole
 * instruction, and the agent publishes its own work, when asked to, through the skills in its
 * copy. How far it takes its work is the session's publish level, said in one sentence after the
 * prompt: commit the work, and from there push the branch, open its pull request, or set it to
 * merge once its checks pass. The sentence goes with the first message of the agent's conversation,
 * and again with a message only once it changed (a new level, a copy more), as every part OpenAgent
 * hands over besides the person's words does (#2527, {@link Told}); the record keeps it apart from
 * the message. A session with no level gets its prompt as written, and its agent commits only when the
 * prompt asks.
 *
 * What reaches the agent from outside comes through the session's inbox: a message written while a
 * turn runs reaches the agent at its next step, and a line still waiting when a turn ends becomes
 * the next turn. A session that asks the person (`SessionContext.asking`, ask's) reads the question a turn's
 * message ends on as its module writes one; when the last turn ended on a question, the agent's
 * tool's or its message's, and nothing waited, the session ends `waiting`, and the answer continues
 * it. A session that does not ask just ends, as done: the person replies with a message.
 */

/** How long naming a session from its report may hold its end up: the small model answers in a few seconds. Well within how long a restart waits for its sessions to pause (`PAUSE_WAIT_MS`), which does not cut it. */
const REPORT_NAMING_TIMEOUT_MS = 15_000

/**
 * What the session's agent is told of its waits in the background, in its framing: a command that waits
 * with no end (a loop watching for a pull request's checks) kept its session running after its turn
 * ended, for as long as it ran, while nobody was asked anything.
 */
export const BACKGROUND_WAITS =
  'Give every wait you leave in the background a time limit, so it ends by itself: `timeout 20m <command>`, or a loop that gives up after a set time. A wait with none keeps your session running after your turn ends, until someone stops it.'

/** The plugin whose check finds what a session of the scheduler's is handed, by its package. */
const SCHEDULER = '@openagt/automations'

/** The detail a stopped session's record carries. */
export const STOPPED_DETAIL = 'stopped by a signal to its process'

/** The detail a session paused for an OpenAgent restart carries (`restart.ts`). */
export const PAUSED_DETAIL = 'paused while OpenAgent restarted: it goes on by itself once OpenAgent is back'

/** What a session's end says beside its status: why it failed, that a signal stopped it, or that it waits for OpenAgent to be back. */
export function detailOf(outcome: SessionOutcome): string | undefined {
  return outcome.status === 'failed' ? outcome.error : outcome.status === 'stopped' ? STOPPED_DETAIL : outcome.status === 'paused' ? PAUSED_DETAIL : undefined
}

const COMMIT_OPENING = 'When you finish, if you changed any file, commit your work'
const PUBLISH_OPENING = `${COMMIT_OPENING}, push your branch`

/**
 * Commit, in the project's own folder (`SessionMark.inFolder`), where the person's uncommitted changes are
 * too: only the session's own, as git-branches' Commit press asks it (`COMMIT_IN_FOLDER_ASK`). The
 * dashboard hands such a session no level, every one taking a branch of its own there; one that is
 * handed Commit all the same never commits the person's changes.
 */
export const IN_FOLDER_COMMIT_LINE = `${COMMIT_OPENING}, on the branch the folder is on: the changes you made, and none of the person's.`

/**
 * How far each level takes the work, every level starting with the commit, a pull request into
 * `prBase` where one is named. The levels that open one name the command that does (`github open`,
 * the github skill's): an agent that opened its request with `gh pr create` left out the first line
 * that command writes, what it runs on and its session's link. The rest is the skills' business.
 */
function levelLine(publish: Publish, prBase?: string): string {
  if (publish === 'commit') return `${COMMIT_OPENING}.`
  if (publish === 'branch') return `${PUBLISH_OPENING} and open no pull request.`
  // Into another branch than the default one, its push merges that branch's latest in, not the default branch's.
  const [push, into, base] = prBase !== undefined ? [`${PUBLISH_OPENING} with \`branches push --base ${prBase}\``, ` into the branch ${prBase}`, ` --base ${prBase}`] : [PUBLISH_OPENING, '', '']
  const opens = `${push} and open its pull request${into}`
  return publish === 'pr' ? `${opens} with \`github open${base}\`.` : `${opens} with \`github open${base} --merge\`, set to merge on its own once its checks pass.`
}

/**
 * What the levels that open a pull request say last (#2526): the sentence asks for no change, it
 * says where the changes asked for go. An agent told to reply to a discussion on someone else's pull
 * request read it as a push to change code, and opened a request of its own nobody asked for.
 */
const NO_REQUEST_ASKED = 'This asks you to change nothing: it only says where the changes you were asked for go. If they belong on an existing pull request you cannot push to, open none: say so and wait.'

/** Whether a level opens a pull request. */
const opensRequest = (publish: Publish): boolean => publish === 'pr' || publish === 'merge'

/** The sentence after a prompt that says how far to take the work, in a session with no pull request branch and no copies of repos. */
export const PUBLISH_LINES: Readonly<Record<Publish, string>> = {
  commit: levelLine('commit'),
  branch: levelLine('branch'),
  pr: `${levelLine('pr')} ${NO_REQUEST_ASKED}`,
  merge: `${levelLine('merge')} ${NO_REQUEST_ASKED}`,
}

/**
 * The sentence a conversation told how far to take its work is told once its level is taken away
 * (Off): the earlier sentence is told once, not with every message, so it would hold on otherwise.
 */
export const NO_LEVEL_LINE = 'The earlier sentence on how far to take your work no longer holds: commit, push or open a pull request only when a message asks.'

/**
 * The copies of the repos a session has as context: their folders, and whether they are all the session
 * has to publish, as in a session with no project, or stand beside its copy of a project.
 */
export interface Copies {
  /** Each copy's folder; more are added while the session goes on ({@link sessionRepos}). */
  folders: string[]
  alone: boolean
  /** Whether the agent may bring in projects of the person's itself (`branches add`): each copy it adds is published as far. */
  bringsIn?: boolean
}

/**
 * The sentence a session adds after a prompt of its agent, the first of its conversation and the first
 * after it changed: that of its publish level, none for a session with none, naming the branch its pull request goes
 * into at a level that opens one. The session sends it after the prompt and writes it down apart
 * from it, so a reader shows the person's words as the person wrote them.
 *
 * One level holds for all the session works in (his pick, over a level per repo): a session with copies
 * of repos is told to take each one it changed as far, on the copy's own branch. A session with
 * no project and no copy is told so of each project it brings in; one that may bring in none has
 * nothing to publish, and gets no sentence. A session in the project's own folder (`inFolder`) is told
 * to commit only its own changes ({@link IN_FOLDER_COMMIT_LINE}).
 */
export function addedLine(publish: Publish | undefined, prBase?: string, copies?: Copies, inFolder = false): string | undefined {
  if (publish === undefined) return undefined
  const folders = copies?.folders ?? []
  if (copies?.alone === true && folders.length === 0 && copies.bringsIn !== true) return undefined
  const line = inFolder && publish === 'commit' ? IN_FOLDER_COMMIT_LINE : levelLine(publish, prBase)
  const each = `each copied repo you changed, on its own branch there: ${folders.join(', ')}.`
  const covered =
    copies?.alone === true && folders.length === 0 ? `${line} That is for each project you bring in and change, on its own branch there.` : folders.length === 0 ? line : copies?.alone === true ? `${line} That is for ${each}` : `${line} Do the same in ${each}`
  return opensRequest(publish) ? `${covered} ${NO_REQUEST_ASKED}` : covered
}

/** The model as a card or a session takes it: named, or left out so the tool starts on its own default. */
export function modelOf(model: string | undefined): { model?: string } {
  return model !== undefined ? { model } : {}
}

/** How hard the model may think, the same way: named, or left out so the tool thinks as it does by default. */
export function effortOf(effort: string | undefined): { effort?: string } {
  return effort !== undefined ? { effort } : {}
}

/** A prompt this process owes the agent, and the level a message taken from the inbox after the session's last turn gave the session with it. */
interface Queued {
  prompt: string
  publish?: string
  /** The repos its message gives the session, by their folders: each copied before it is sent. */
  repos?: string[]
  /** The Context its message gives the session from it on. */
  context?: ContextPick
  /** The model and the effort its message gives the session from it on. */
  agent?: AgentPick
  /** The agent provider's account its message moves the session to, by its name. */
  account?: string
  /** The images it goes with, by their names in the image store. */
  images?: string[]
  /** The files it goes with, by their names in the file store. */
  files?: string[]
  /** The line it is made of: what waits again for the session, when a restart pauses it before it was sent. None for the leg's own prompt. */
  line?: PromptLine
  /** Who it is from. */
  by?: By
}

/** An inbox line as the prompt it becomes, with the level its message carries. */
function queued(line: PromptLine): Queued {
  return {
    line,
    prompt: promptOf(line),
    ...(line.kind === 'message' && line.publish !== undefined ? { publish: line.publish } : {}),
    ...(givenRepos(line).length > 0 ? { repos: givenRepos(line) } : {}),
    ...(givenContext(line) !== undefined ? { context: givenContext(line)! } : {}),
    ...(givenAgent(line) !== undefined ? { agent: givenAgent(line)! } : {}),
    ...(givenAccount(line) !== undefined ? { account: givenAccount(line)! } : {}),
    ...attachmentsOf(line),
    ...byField(byOf(line.by)),
  }
}

/**
 * The agent provider's session in `workspace`, the session's own folder `own` holding its inbox, from its start to the end of the last turn this process owes
 * it, its live record kept in `dir`: how the session ended. A signal to stop asks the agent to end its
 * turn where it is; `leg.killed` ends its process tree at once. `asking` is how the session asks the
 * person, when it does. `given` is what the steps before had to tell the agent (`SessionContext.context`),
 * handed over with the first prompt this process sends, after the text the session was given to attach:
 * each part the conversation was not told yet ({@link Told}). `copies` is the copies of repos the
 * session has, which its publish sentence names; `folder` what copies more while it goes on.
 */
export async function sessionTurns(leg: Leg, { workspace, own }: { workspace: string; own: string }, dir: string, stopped: AbortSignal, env: Readonly<Record<string, string>>, asking?: SessionAsking, given: readonly ToldPart[] = [], copies?: Copies, folder?: SessionFolder): Promise<SessionOutcome> {
  const { id: _id, status: _status, endedAt: _endedAt, ...startCard } = leg.card
  const continued = leg.earlier !== undefined
  const resumeAgentProviderSessionId = leg.earlier?.agentProviderSessionId
  const inbox = inboxPath(own)
  // What the conversation this leg goes on with was told already, kept as each message goes: each part goes once.
  const told = Told.from(leg.earlier?.diary ?? [], resumeAgentProviderSessionId)
  let end: SessionOutcome = { status: 'done' }
  let agentProviderSession: AgentProviderSession | undefined
  try {
    agentProviderSession = await leg.driver.start({
      onEvent: event => told.heard(event),
      cwd: workspace,
      // The session's skills are linked in its own folder: the one its agent starts in, but for a session in the project's folder.
      ...(own !== workspace ? { skillsFolder: own } : {}),
      env,
      system: BACKGROUND_WAITS,
      signal: leg.killed,
      stop: stopped,
      ...(resumeAgentProviderSessionId !== undefined ? { resumeAgentProviderSessionId } : {}),
      log: { dir, card: { id: leg.id, ...startCard }, continue: continued },
    })
  } catch (err) {
    end = { status: 'failed', error: errorMessage(err) }
  }
  if (agentProviderSession?.log) leg.live = agentProviderSession.log
  const naming = nameSession(leg, agentProviderSession, stopped)
  const repos = sessionRepos(leg, agentProviderSession, copies, folder)
  const level = publishLevel(leg, agentProviderSession, copies, repos, told)
  const context = sessionContext(leg, agentProviderSession)
  const agent = sessionAgent(leg, agentProviderSession)
  // A line the driver takes from the inbox: what it changes of the level and the repos, then of the Context, the model and the effort, and the ones in force from it on;
  // the account it picks goes with it alone, as the session stays on the account its turn takes.
  const onInboxLine = async (line: PromptLine, sent: DriverPromptOptions): Promise<DriverPromptOptions> => {
    const { account: _account, ...before } = sent
    const said = await level.onInboxLine(line, before)
    await context.take(givenContext(line))
    await agent.take(givenAgent(line))
    return { ...agent.on(context.capped(said)), ...accountOf(givenAccount(line)) }
  }
  // A message read while the turn sessions that picks another model, effort or account ends it, and goes as the next prompt.
  const ownTurn = (line: Extract<PromptLine, { kind: 'message' }>): boolean => agent.changes(line) || movesAccount(line, agentProviderSession)
  const unwatch = repos.watch()
  try {
    // The prompts this process owes the agent: the session's own, then the lines that reached the
    // inbox after the last turn took it but while the card still said running. Whoever wrote
    // them was told the session has them, so this process sends them before it lets the session go.
    let queue: Queued[] = [{ prompt: leg.prompt, ...attachments(leg), ...(leg.pick !== undefined ? { agent: leg.pick } : {}), ...accountOf(leg.account), ...byField(leg.by) }, ...(leg.queued ?? []).map(queued)]
    // A continued session whose agent never took a prompt had no conversation: it begins one, as a fresh session does.
    let resume = continued && (resumeAgentProviderSessionId !== undefined || (leg.earlier?.diary.some(line => line.kind === 'start') ?? false))
    // A continued session whose record names no conversation it had has none to go on with: it starts afresh.
    let fresh = resume && resumeAgentProviderSessionId === undefined
    // Handed over with the first prompt this process sends, each part the conversation does not have yet.
    const fromCheck = leg.attached !== undefined && leg.by !== undefined && isOpenAgent(leg.by) && leg.by.openagent === 'scheduler'
    const parts: ToldPart[] = [...(leg.attached !== undefined ? [{ text: leg.attached, ...(fromCheck ? { plugin: SCHEDULER } : {}) }] : []), ...given]
    let first = true
    while (agentProviderSession) {
      end = { status: 'done' }
      let failure: unknown
      let lastText = ''
      let asked: Question | undefined
      // What the last turn took from the inbox and its agent never read.
      let held: InboxLine[] = []
      // What the last turn's agent was still running when a restart ended it.
      let cutOff: string[] = []
      // How many of the queue's prompts were sent: a pause keeps the ones after them for when the session goes on.
      let sentCount = 0
      try {
        for (const [i, { prompt, publish, images, files, repos: given, context: pick, agent: picked, account, by }] of queue.entries()) {
          // Stopped between two prompts: the rest are not sent.
          if (stopped.aborted) break
          sentCount = i + 1
          await level.take(publish)
          await context.take(pick)
          await agent.take(picked)
          // The repos its message gives the session are copied first, and it goes with the line saying where.
          const where = given !== undefined ? await repos.add(given) : undefined
          // Only the last one drains the inbox: a line written meanwhile comes after these.
          const last = i === queue.length - 1
          const opening = first
          first = false
          // What goes with it besides the words: what the conversation was not told yet, or all of it for one that starts afresh.
          // Who it is from, when that is not the session's person.
          const from = fromLine(by, leg.mark.startedFor)
          const extras = (): DriverPromptOptions => {
            const untold = opening ? told.newParts(parts) : []
            const handed = [...(from !== undefined ? [{ text: from }] : []), ...untold, ...(where !== undefined ? [{ text: where }] : [])]
            // What the scheduler's check found goes first (no line says who for OpenAgent): its log names it apart too, for the page to show it alone.
            const found = fromCheck && untold[0] === parts[0] ? { found: leg.attached! } : {}
            return { ...(handed.length > 0 ? { attached: handed } : {}), ...found, ...level.added() }
          }
          const base = agent.on(context.capped({
            ...(last ? { inbox, onInboxLine, ownTurn } : {}),
            ...accountOf(account),
            ...(resume ? { resume: true } : {}),
            ...(images !== undefined ? { images } : {}),
            ...(files !== undefined ? { files } : {}),
            ...(asking ? { questionIn: asking.questionIn } : {}),
            ...byField(by),
          }))
          const current = agentProviderSession
          const anew = (): Promise<DriverTurn> => {
            told.forget()
            return afresh(current, leg, prompt, { ...base, ...extras() })
          }
          const turn = fresh
            ? await anew()
            : await current.prompt(prompt, { ...base, ...extras() }).catch((err: unknown) => {
                if (err instanceof ConversationGoneError) return anew()
                throw err
              })
          fresh = false
          lastText = turn.text
          asked = turn.question
          held = turn.held ?? []
          cutOff = turn.cutOff ?? []
          resume = true
        }
      } catch (err) {
        end = { status: 'failed', error: errorMessage(err) }
        failure = err
        // The conversation the failed turn began is the one what comes next goes on with.
        resume ||= agentProviderSession.log?.card.caller?.['agentProviderSessionId'] !== undefined
      }
      // The copies its agent added on its own meanwhile (`add`) are the session's from here on.
      await repos.found()
      if (stopped.aborted) end = { status: stopped.reason === FOR_RESTART ? 'paused' : 'stopped' }
      else if (end.status === 'done' && asking) {
        // The last turn asked and nothing waited in the inbox: the session ends here, waiting, and
        // keeps its copy for the answer to resume it.
        const question = (asked ?? asking.questionIn(lastText))?.title
        if (question !== undefined) end = { status: 'waiting', question }
      }
      await naming.fromReport(end.status, lastText)

      const live = agentProviderSession.log
      if (!live) break
      // The ended line leaves out a reason the diary already holds: the agent's error line, written
      // just before its process exited, says it, so the ended line says only that the agent exited.
      // A pause is OpenAgent's: the session's log says so.
      await live.end(end.status, end.status === 'failed' && failure instanceof AgentExitError ? failure.exit : detailOf(end), end.status === 'paused' ? { openagent: 'restart' } : undefined)
      await live.settled()

      // The card says ended now, so a line written from here on goes to the project's resume
      // hook, which waits for this process. What is in the inbox was written before: this
      // process's to send. A stopped session was stopped on purpose; what reached it is dropped. A paused
      // one keeps it, for when it goes on (`restart.ts`), with the prompts this process owed and never sent.
      // The queue's prompts never sent (a pause, a turn that failed) came first: lines a resume or the inbox owed the agent before this turn took more.
      const unsent = queue.slice(sentCount).flatMap(each => (each.line !== undefined ? [each.line] : []))
      if (end.status === 'paused') {
        leg.unread = [...unsent, ...held, ...(await takeInbox(inbox))]
        leg.cutOff = cutOff
      }
      if (end.status === 'stopped' || stopped.aborted) break
      // Then what was said to the session once its card said ended ({@link waitingPath}): after the inbox, which came first.
      const waiting = waitingPath(leg.repo, leg.id)
      let lines = [...promptLines([...unsent, ...(await takeInbox(inbox))]), ...promptLines(await takeInbox(waiting))]
      // A message queued for later answers no question: while only those wait, they wait on for the answer.
      if (end.status === 'waiting' && lines.every(line => line.kind === 'message' && line.later)) {
        for (const line of lines) await appendInbox(waiting, line)
        lines = []
      }
      queue = lines.map(queued)
      if (queue.length === 0) break
      await live.reopen()
    }
  } finally {
    unwatch()
    await agentProviderSession?.dispose().catch(() => {})
  }

  // The name lands on the card before the record is copied: a session named after that copy would be
  // named only in its copy, which is removed with the session.
  await naming.done
  return end
}

/**
 * The session's short name, asked of a small model beside the first turn (`title.ts`), or as the session
 * began, before its copy was made, when it was a fresh one no other tool marked (`runSession`):
 * a session that is being continued was named when it began, and one whose agent never started has
 * nothing to name. `OPENAGENT_NAME_SESSION=0` is the person's setting, put in this process's environment by whoever
 * started it: naming costs money for something only a person looks at, so it can be declined.
 * A bare command is named later, from its agent's report (`fromReport`); but one session for a thread on
 * the git host (`/reply`), handed what was written there, is named after that as it starts, and
 * from its report only when that gave no name: an issue of one short line and two images (#2689)
 * gave none, and the session kept its command as its name. So is one started for a task that is
 * known (`run --task`: the queue entry `/work-queue` was handed), after that task, and one started
 * for items that are known (`run --item`: the tickets `/plan-tickets` was handed), after its command and them.
 *
 * A bare command still unnamed is named from the report of whichever leg first ends done, not the
 * first leg's alone: a session OpenAgent paused in its first minute (#2452), or one that ended on a
 * question, ends that leg with no report of its work, and its next leg, the one that does the work,
 * was never named, so the session kept its command ("/work-queue · Needs merge").
 */
function nameSession(leg: Leg, agentProviderSession: AgentProviderSession | undefined, stopped: AbortSignal): { done: Promise<void>; fromReport(status: LogEndStatus, report: string): Promise<void> } {
  const unnamed = process.env.OPENAGENT_NAME_SESSION !== '0' && agentProviderSession !== undefined && leg.card.title === undefined
  const mayName = unnamed && leg.earlier === undefined
  // What the session was asked, on every leg: a continued leg's prompt is the message that continues it.
  const bare = namesNoWork(leg.card.intent ?? leg.prompt)
  const handed: { prompt: string; from: NamedFrom } | undefined =
    !mayName || !bare
      ? undefined
      : leg.task !== undefined
        ? { prompt: leg.task, from: 'task' }
        : leg.items !== undefined
          ? { prompt: itemsToName(leg.prompt, leg.items), from: 'items' }
          : leg.mark.for !== undefined && leg.attached !== undefined
            ? { prompt: leg.attached, from: 'handed' }
            : undefined
  let fromReport = unnamed && bare
  // A fresh session's name was asked for as the session began (`runSession`): it is dropped when the session will
  // not take it, and stopped with the session.
  const asked = leg.named
  if (asked && (!mayName || stopped.aborted)) asked.stop.abort()
  else if (asked) stopped.addEventListener('abort', () => asked.stop.abort(), { once: true })
  const titled = async (title: string | undefined): Promise<void> => {
    if (title !== undefined) await agentProviderSession?.log?.title(title)
  }
  // The card says while the name is being asked, and only then: a list holds the session's place for it.
  const asking = mayName && (!bare || handed !== undefined)
  if (asking) void agentProviderSession?.log?.patch({ caller: { naming: true } })
  // The name asked as the session starts; none when it was not asked, or the ask gave none.
  const atStart: Promise<string | undefined> = asking
    ? (asked?.title ?? nameFor(leg.driver, { ...(handed ?? { prompt: leg.prompt }), model: leg.model, signal: stopped })).catch(() => undefined)
    : Promise.resolve(undefined)
  return {
    done: asking ? atStart.then(titled).then(() => agentProviderSession?.log?.patch({ caller: { naming: undefined } })) : Promise.resolve(),
    // Named from its first report once its status is settled, before it is said ended, so the
    // name's line in the diary comes before the ended one; a stop meanwhile only cuts the naming
    // short. A question is no report of the work, and a few seconds is all a name may hold the
    // end up.
    //
    // A pause meanwhile does not cut it: the turn is over, the session ends done whatever comes, and
    // the restart waits longer for its sessions (`PAUSE_WAIT_MS`) than this naming may take. Cut, it
    // left the session unnamed for good, as no leg comes after a done one to name it.
    async fromReport(status, report) {
      if (!fromReport || status !== 'done' || report.trim() === '') return
      fromReport = false
      // One named from what it was handed is named from its report only when that gave no name.
      if ((await atStart) !== undefined) return
      const cut = new AbortController()
      const onStop = () => {
        if (stopped.reason !== FOR_RESTART) cut.abort()
      }
      if (stopped.aborted) onStop()
      else stopped.addEventListener('abort', onStop, { once: true })
      try {
        await titled(await nameFor(leg.driver, { prompt: report, model: leg.model, from: 'report', signal: cut.signal, timeoutMs: REPORT_NAMING_TIMEOUT_MS }))
      } finally {
        stopped.removeEventListener('abort', onStop)
      }
    },
  }
}

/**
 * The sentence after a prompt, when the conversation was not told it last, and the mark that keeps
 * the level it says: a message can change
 * the level from there on (`publish` on its inbox line, or on a line queued after the session's last
 * turn), and the record says so then.
 */
function publishLevel(
  leg: Leg,
  agentProviderSession: AgentProviderSession | undefined,
  copies: Copies | undefined,
  repos: SessionRepos,
  told: Told,
): { added(): { added?: string }; take(word: string | undefined): Promise<void>; onInboxLine(line: PromptLine, sent: DriverPromptOptions): Promise<DriverPromptOptions> } {
  // Said as things stand when it is sent: a message may have changed the level, or given the session more copies. Only
  // when the conversation was not told it last: a sentence it has goes again only once it changed.
  const added = (): { added?: string } => {
    const now = addedLine(leg.mark.publish, leg.mark.prBase, copies, leg.mark.inFolder === true) ?? (told.hasSentence() ? NO_LEVEL_LINE : undefined)
    const line = told.newSentence(now)
    return line !== undefined ? { added: line } : {}
  }
  const take = async (word: string | undefined): Promise<void> => {
    const level = publishChange(word)
    if (level === undefined) return
    const { publish: _was, ...rest } = leg.mark
    leg.mark = { ...rest, ...(level !== null ? { publish: level } : {}) }
    await agentProviderSession?.log?.patch({ caller: { runner: leg.mark, publish: leg.mark.publish } })
  }
  return {
    added,
    take,
    // A line the driver takes from the inbox is handed here first: a message may say how far the session
    // takes its work from it on, and give the session more repos, copied before it goes, with the line
    // saying where; a line goes with the sentence in force now when the conversation was not told it
    // last, as a line handed over in a later turn may have changed it, and with who it is from when
    // that is not the session's person.
    onInboxLine: async (line, sent) => {
      if (line.kind === 'message') await take(line.publish)
      const where = givenRepos(line).length > 0 ? await repos.add(givenRepos(line)) : undefined
      const attached = [fromLine(byOf(line.by), leg.mark.startedFor), where].flatMap(text => (text !== undefined ? [{ text }] : []))
      const { added: _was, attached: _attached, ...rest } = sent
      return { ...rest, ...added(), ...(attached.length > 0 ? { attached } : {}) }
    },
  }
}

/**
 * How much conversation the session holds as its process goes on: the pick its mark keeps, which a
 * message can change from it on (the session box's Context, #2598), the record saying so at once;
 * each prompt goes with its cap, which the agent provider compacts the conversation at.
 */
function sessionContext(leg: Leg, agentProviderSession: AgentProviderSession | undefined): { take(pick: ContextPick | undefined): Promise<void>; capped(sent: DriverPromptOptions): DriverPromptOptions } {
  return {
    async take(pick) {
      if (pick === undefined || pick === leg.mark.context) return
      leg.mark = { ...leg.mark, context: pick }
      await agentProviderSession?.log?.patch({ caller: { runner: leg.mark } })
    },
    capped(sent) {
      const { contextCap: _was, ...rest } = sent
      const cap = contextCapOf(leg.mark.context)
      return cap !== undefined ? { ...rest, contextCap: cap } : rest
    },
  }
}

/** The account a prompt picks, as its options name it. */
function accountOf(account: string | undefined): { account?: string } {
  return account !== undefined ? { account } : {}
}

/**
 * Whether a message moves the session to another account than the one its record says it is on:
 * the turn under way keeps its account to its end, as a turn's process is signed in to one. Where
 * the record says none yet, any account picked is another.
 */
function movesAccount(line: PromptLine, agentProviderSession: AgentProviderSession | undefined): boolean {
  const account = givenAccount(line)
  return account !== undefined && account !== agentProviderSession?.log?.card.account
}

/**
 * The model and the effort the session runs on as its process goes on: the leg's, which a message
 * can change from it on (the session box's Model and Effort), the record saying so at once; each
 * prompt goes with them. The agent provider stays the one the session started on: a model is always
 * one of its own, as no agent provider can open another's conversation.
 *
 * A pick is checked against the models the agent provider lists, read the first time one comes: a
 * model it does not list is not taken, nor an effort its model does not take, nor a model that
 * holds less than the conversation does now (no agent provider was seen compacting a conversation
 * for a smaller model it resumes on); the session's log says why. An agent that cannot list its
 * models has its pick taken as it is: its turn says so if its agent refuses it.
 */
function sessionAgent(leg: Leg, agentProviderSession: AgentProviderSession | undefined): { changes(line: PromptLine): boolean; take(pick: AgentPick | undefined): Promise<void>; on(sent: DriverPromptOptions): DriverPromptOptions } {
  const inForce = (): AgentPick => ({ ...modelOf(leg.model), ...effortOf(leg.effort) })
  const differs = (to: AgentPick): boolean => to.model !== leg.model || to.effort !== leg.effort
  // The agent provider's models, read the first time a pick comes; `known` once they are in.
  let listing: Promise<DriverModel[] | undefined> | undefined
  let known: DriverModel[] | undefined
  const listed = (): Promise<DriverModel[] | undefined> =>
    (listing ??= (leg.driver.listModels?.().catch(() => undefined) ?? Promise.resolve(undefined)).then(models => (known = models !== undefined && models.length > 0 ? models : undefined)))
  const say = (message: string): Promise<void> => agentProviderSession?.log?.record({ type: 'notice', message }) ?? Promise.resolve()
  const entry = (models: readonly DriverModel[], id: string): DriverModel | undefined => models.find(one => one.id === id || one.resolvedId === id)
  /** Why the session does not take a pick, by the models its agent lists: none where it takes it. */
  const refusal = (to: AgentPick, models: readonly DriverModel[]): string | undefined => {
    if (to.model === undefined) return undefined
    const model = entry(models, to.model)
    const now = leg.model !== undefined ? (entry(models, leg.model)?.name ?? leg.model) : 'the model it runs'
    if (model === undefined) return `${to.model} is not a model of this agent provider. The session continues with ${now}.`
    const used = agentProviderSession?.log?.card.contextTokens
    if (used !== undefined && model.contextWindow !== undefined && used > model.contextWindow)
      return `${model.name} holds ${capWords(model.contextWindow)} tokens and this conversation has ${capWords(used)}, so the session continues with ${now}. To switch, first pick a Context of ${capWords(model.contextWindow)} or less. Once the agent has compacted the conversation, pick ${model.name} again.`
    return undefined
  }
  /** The pick as the session takes it, or why it is not taken. */
  const checked = async (to: AgentPick): Promise<AgentPick | { refused: string }> => {
    const models = await listed()
    if (models === undefined) return to
    const refused = refusal(to, models)
    if (refused !== undefined) return { refused }
    const model = to.model !== undefined ? entry(models, to.model) : undefined
    if (model !== undefined && to.effort !== undefined && !(model.efforts ?? []).some(one => one.id === to.effort)) {
      await say(`${model.name} does not offer the effort ${to.effort}, so it uses its default effort.`)
      return modelOf(to.model)
    }
    return to
  }
  return {
    // A turn is not ended for a pick that will not be taken, where the agent's models are in by then.
    changes(line) {
      const pick = givenAgent(line)
      if (pick === undefined) return false
      void listed()
      const to = pickedFrom(inForce(), pick)
      return differs(to) && (known === undefined || refusal(to, known) === undefined)
    },
    async take(pick) {
      if (pick === undefined) return
      const asked = pickedFrom(inForce(), pick)
      if (!differs(asked)) return
      const to = await checked(asked)
      if ('refused' in to) return say(to.refused)
      if (!differs(to)) return
      leg.model = to.model
      leg.effort = to.effort
      leg.mark = { ...leg.mark, picked: to }
      // The card says the pick until the agent names the model it runs, its full id; an effort left to the model is none until it says one.
      await agentProviderSession?.log?.patch({ ...modelOf(to.model), effort: to.effort, caller: { runner: leg.mark } })
    },
    on(sent) {
      const { model: _model, effort: _effort, ...rest } = sent
      return { ...rest, ...inForce() }
    },
  }
}

/** The session's repos as its process goes on ({@link sessionRepos}). */
interface SessionRepos {
  /** Copy the repos in these folders into the session: the line telling the agent where they are, or why they are not. */
  add(folders: readonly string[]): Promise<string | undefined>
  /** Take in the copies the agent added itself since. */
  found(): Promise<void>
  /**
   * Take each in as the agent adds it, until the answer is called: the session is its project's
   * from then on, in its lists and its records (`writeSession`'s copies), while its turn goes on.
   */
  watch(): () => void
}

/**
 * The session's repos while its process runs: the ones its mark names, more given with a message
 * (a tick in Context), and the copies its agent added with `add`. Each one comes into the mark, and
 * the record says so at once; its folder joins the copies the publish sentence names, and a resume
 * starts with it.
 */
function sessionRepos(leg: Leg, agentProviderSession: AgentProviderSession | undefined, copies: Copies | undefined, folder: SessionFolder | undefined): SessionRepos {
  const home = sessionsHome()
  let looking = Promise.resolve()
  const keep = async (repos: SessionRepo[]): Promise<void> => {
    leg.mark = { ...leg.mark, repos }
    if (copies) copies.folders = repos.map(repo => join(sessionFolder(home, leg.id), repo.name))
    await agentProviderSession?.log?.patch({ caller: { runner: leg.mark, repos } })
  }
  return {
    add(folders) {
      const added = looking.then(async () => {
        try {
          const have = leg.mark.repos ?? []
          if (folder === undefined) throw new Error('that takes the module git-branches, which this OpenAgent does not have')
          const given = await folder.addRepos({ id: leg.id, repos: have }, folders)
          if (given.repos.length > have.length) await keep(given.repos)
          return given.tell
        } catch (err) {
          return `Context: ${folders.join(', ')} could not be copied into this session: ${errorMessage(err)}`
        }
      })
      looking = added.then(() => {})
      return added
    },
    found,
    watch() {
      // A copy appears in the folder whole, under its own name: a dot-name is one being made, or no copy.
      const watcher = (() => {
        try {
          return watch(sessionFolder(home, leg.id), (_event, name) => {
            if (typeof name === 'string' && !name.startsWith('.')) void found()
          })
        } catch {
          // No folder yet: a session in a project has one only once it has copies.
          return undefined
        }
      })()
      watcher?.on('error', () => watcher.close())
      return () => watcher?.close()
    },
  }

  /** The copies found since, taken in one look after another, and after the repos given meanwhile: two at once would each keep the repos as it found them, one of them without the other's. */
  function found(): Promise<void> {
    looking = looking.then(async () => {
      const have = leg.mark.repos ?? []
      const more = (await folder?.foundRepos({ id: leg.id, repos: have }).catch(() => [])) ?? []
      if (more.length > 0) await keep([...have, ...more])
    })
    return looking
  }
}

/** The line a continued session's record gets where its agent provider starts a fresh conversation. */
export const AFRESH_NOTICE = "The agent provider no longer has this session's conversation. A new one starts here, and the agent first reads this session's log."

/** What the agent of a session going on in a fresh conversation is handed after its prompt: where its earlier work is. */
export function earlierWorkLine(id: string, pr: { url: string } | undefined): string {
  return `Your earlier conversation in this session is gone, so this one starts without it. Before anything else, read what you did before: this session's record, \`logs show ${id}\`${pr ? `, and the whole thread of its pull request, ${pr.url}` : ''}.`
}

/**
 * A continued session's prompt in a fresh conversation (#2042): its agent no longer has the one the
 * record names, or the record names none. The session stays the same session, its record and branch, and
 * its record says where the fresh conversation starts; the agent reads its own record first, the
 * diary that kept what it said, which outlives the agent's own copy of the conversation.
 */
async function afresh(agentProviderSession: AgentProviderSession, leg: Leg, prompt: string, sent: DriverPromptOptions): Promise<DriverTurn> {
  await agentProviderSession.log?.record({ type: 'notice', message: AFRESH_NOTICE })
  // What this process had to hand over (the copies made for it now) still goes, after the line on the earlier work.
  return agentProviderSession.prompt(prompt, { ...sent, resume: false, attached: [{ text: earlierWorkLine(leg.id, leg.card.pr) }, ...(sent.attached ?? [])] })
}
