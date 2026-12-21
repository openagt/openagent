import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentMeta } from '../../src/index.js'
import { worksInFolder, type AgentCalls, type ContextPick, type RunEvent, type RunOptions } from '@openagt/hooks'
import { useLoaded } from '../lib/use-async.js'
import { agentOutcome, cardOutcome, isAgentActive, pendingChoices, shownStatus } from '../lib/live-state.js'
import { useAgentFeed } from '../lib/use-agent-feed.js'
import { AgentActionBar } from './AgentActionBar.js'
import type { StartPicks } from '../lib/started-from.js'
import type { ContextSet } from '../lib/use-context-set.js'
import { AgentComposer } from './AgentComposer.js'
import { QueuedBar } from './QueuedBar.js'
import { onRunCheckout } from '../rpc/reads.js'
import { backgroundFinished, backgroundSince, backgroundWait, quotaNow } from '../lib/session-log.js'
import { useOptionsAt } from './Places.js'
import { useMessagesOnTheirWay } from '../lib/use-messages-on-their-way.js'
import { AgentFeed } from './AgentFeed.js'
import { ImageFiles, IssueLinks } from '../lib/markdown-links.js'
import { inFilesPane } from '../lib/file-edits.js'
import { useProjects } from '../lib/shell-projects.js'
import { CallRun, Checkout, OpenChange, OpenFile, RunCalls } from './ToolCalls.js'
import { ChatNote, ChatPane } from './ChatPane.js'
import { LostStreamNotice } from './LostStreamNotice.js'
import { ModuleSlot } from './ModulePageView.js'
import { useMountedModules } from '../lib/use-modules.js'
import { AgentDetails, type AgentDetailsCard } from './AgentDetails.js'
import { usePaneOpeners } from '../lib/reveal.js'
import { agentOf, cappedWindow, modelContextWindow, useAgents } from '../lib/agents.js'
import { useNextOptions } from '../lib/next-options.js'
import type { ContextChoice } from './ContextCaps.js'
import { ContextCircle } from './ContextCircle.js'
import { hostOf, useRunHosts } from '../lib/run-hosts.js'
import { HOST_ICON, THIS_COMPUTER } from './RunOnMenu.js'
import { ActivityButton, ActivityPanel, useActivityPlace } from './ActivityPanel.js'
import { useNextStep } from './NextStep.js'
import { RunOnWords } from './RunOnMenu.js'
import { RowSaid } from './ui/row-item.js'
import { OpenChanges } from './WorkRow.js'
import { useOpenChanges } from './Panes.js'
import { callSubagents } from '../lib/subagents.js'
import { currentPr, runPrs } from '../lib/pr-marks.js'
import { sentMessages } from '../lib/sent-messages.js'
import { CallDetailsOf } from '../lib/call-details.js'
import { NO_WINDOW, isPrompt, type LogWindow } from '../../src/client.js'
import { Laptop } from 'lucide-react'

// One session's view, whether it is running or finished (#1026).
//
// This used to be two components — AgentLive and AgentReplay — and the page swapped one for the other
// the instant an agent's status flipped. Everything remounted at once: the action bar blanked while
// its git read went out again, the output was replaced by "Loading session…" while the archived
// log was fetched, the agent overview disappeared, and the composer was rebuilt. A session ending is
// the moment you are most likely to be reading it, and the whole page flinched.
//
// So the frame is stable and only its contents change: the same bar, feed and composer stay
// mounted, and `live` decides what they say. The log is the same log — while the agent is live it
// arrives over the channel, and once it ends the archived copy is read and swapped in behind the
// events already on screen.
/** How long the bar waits for the run's own reads before it shows the facts that are in. */
const READY_WAIT_MS = 1_000

export function AgentView({
  projectId,
  agentId,
  events,
  before = NO_WINDOW,
  onOlder,
  loadingOlder = false,
  live,
  card,
  picks,
  label,
  naming,
  projectName,
  target,
  startedOn,
  files,
  lost = false,
  writing = '',
  thinking = '',
  replayed = true,
  startedWith,
  onContinued,
  contextSet,
  onDeleted,
  onBack,
}: {
  projectId: string
  /** Which run this is (#749). */
  agentId: string
  /** The live channel's events for this agent — all there is while it runs. */
  events: RunEvent[]
  /** Those events are the end of the run's log (`src/log-window.ts`): where they start in it, and what is read of the lines before them. With none, they are the whole log. */
  before?: Pick<LogWindow, 'from' | 'turns' | 'earlier' | 'sent'> | undefined
  /** Read the batch of lines before the place `before` in the run's log: called as the reader nears the first row of the chat. */
  onOlder?: ((before: number) => void) | undefined
  /** That batch is being read. */
  loadingOlder?: boolean
  /** Whether the agent is still running; `null` while the daemon's list of agents has not been read, so it is not known yet. */
  live: boolean | null
  /** What the run's card says, off the runs poll: what the feed cannot carry (the details strip's facts, how the agent was set up, whether its record is being saved). Absent until the card is listed. */
  card?: (AgentDetailsCard & Pick<AgentMeta, 'status' | 'intent' | 'saving' | 'workspace' | 'resumeCommand' | 'branch' | 'base' | 'host' | 'otherHost' | 'publish' | 'earlierPrs' | 'copyPrs' | 'pr' | 'prState' | 'prTitle' | 'prDiff' | 'prChecks' | 'prConflictsWith' | 'options' | 'codingAccount'> & Partial<Pick<AgentMeta, 'endedAt' | 'updatedAt' | 'under' | 'backgroundSince'>>) | undefined
  /** What the launcher said about this run as it started it: shown until the run's record says it. */
  picks?: StartPicks | undefined
  /** The session's own name — the same label the rail shows (#1030). It leads the action bar as
   * the stable identity, so the branch renaming itself near the end of an agent (#736) reads as a
   * detail changing rather than the whole view changing. */
  label?: string | undefined
  /** The name is still being made, so the bar holds its place and shows it letter by letter. */
  naming?: boolean | undefined
  /** The session's project, said by the button under the message box. */
  projectName?: string | null | undefined
  /** Where the agent executes: a host beside this computer's, by its id (`run.host`: a CI runner's, Claude Code on the web's `web`); none, or `local`, for this computer's. */
  target?: string | undefined
  /** The host a run just started goes to, by its name, until its card says where it runs: said under the message box. */
  startedOn?: string | undefined
  files: string[]
  /** The live channel's health (#948) — surfaced as a banner under the top bar. */
  lost?: boolean
  /** The message the agent is writing, as far as it has got: shown after the feed while it runs. */
  writing?: string
  /** What the agent is thinking, as far as it has got: the live row says it while it thinks. */
  thinking?: string
  /** The live channel has brought the lines the run had written when it was opened; false while it replays them. */
  replayed?: boolean
  /** The prompt this page just started the agent with: shown until the agent's own prompt line arrives. */
  startedWith?: string | undefined
  /** A message continued this ended session (#959): it goes live again, on this page if it is still the one shown. */
  onContinued?: ((intent: string) => void) | undefined
  /** The shell's Context, for the message box to send with the next message. */
  contextSet?: ContextSet | undefined
  /** Leave this session after it is deleted (#1032) — back to the project home. */
  onDeleted?: (() => void) | undefined
  /** A phone's back arrow in the top bar: to the page shown before. */
  onBack?: (() => void) | undefined
}) {
  // The log on screen: the live channel's while the agent works, its archive once it has ended.
  const channel = useMemo<LogWindow>(() => ({ from: before.from, turns: before.turns, earlier: before.earlier, sent: before.sent, events }), [before.from, before.turns, before.earlier, before.sent, events])
  const { archived, shown, window, feedLive } = useAgentFeed(projectId, agentId, live, channel, replayed)
  // What is read off the whole run and not off its rows (what it spent, its errors, its session):
  // the lines shown, after what the page was sent of the lines before them.
  const linesRead = useMemo(() => (window.earlier.length > 0 ? [...window.earlier, ...shown] : shown), [window.earlier, shown])
  const older = useMemo(() => (onOlder && window.from > 0 ? () => onOlder(window.from) : undefined), [onOlder, window.from])
  // The batch before the place after a line is one that holds it, up to the lines the chat holds.
  const readBack = useMemo(() => (onOlder ? (place: number) => onOlder(place + 1) : undefined), [onOlder])
  // Where `#12` in an answer leads: the page the first module that links the project's references
  // gives it (`chat.references`), by the project's repository address. With none, `#12` stays text.
  const issueLinks = useIssueLinks(projectId)

  // Whether the agent is still working. A run that stops on a question ends `waiting` rather than
  // staying up, so a live run is a working one. One not known yet is neither working nor ended:
  // nothing is read for it and the bar waits.
  const working = live === true

  // What is set up for the agent before it begins, off its card: the chat's last row says its steps as they go.
  const { workspace, branch, driver, model } = card ?? {}
  // An agent just started on a host has no card listed yet: the host's name says where it runs.
  const elsewhere = (target !== undefined && target !== 'local') || startedOn !== undefined
  const setup = useMemo(() => ({ workspace, branch, driver, elsewhere }), [workspace, branch, driver, elsewhere])
  // The coding agent the run is on: how its calls read in the chat. And how full this session's
  // context is: the run's own last reading, against what its agent says the model holds. Either
  // missing, no circle. The model itself is said by its agent's control.
  const ranOn = agentOf(useAgents(), driver)
  // The window its CLI said at the run's last turn, else what its agent says of the model; its
  // session's cap where that is less, which is where its agent compacts it.
  const modelWindow = card?.contextWindow ?? modelContextWindow(ranOn, model)
  const contextWindow = cappedWindow(modelWindow, card?.contextCap)
  // Where the agent runs, for the Activity panel and, when not here, under the message box: a host by its own name. A run another
  // computer started is named by that computer: it did not run here.
  const host = hostOf(target)
  const hosts = useRunHosts(host !== undefined ? projectId : null)
  const runsOn = startedOn ?? (host !== undefined ? (hosts.find(one => one.id === host)?.label ?? 'Another host') : card?.otherHost && card.host ? card.host : THIS_COMPUTER)
  const [open, setOpen] = useState(false)
  // What the installed modules add to this run's page: a strip above the chat: a host's word on a run it runs, say where the run is.
  const notices = useMountedModules().views['chat.notice'].filter(notice => notice.projects.includes(projectId))
  // What a row of the chat opens in a pane beside it: a changed file, a file a step names
  // ("Read index.html"), a live screen, a subagent.
  const { onOpenChange, onOpenFile, onOpenScreen, onOpenSubagent } = usePaneOpeners(projectId, agentId)
  const toggle = useCallback(() => setOpen(o => !o), [])
  // What the file of an image a reply shows opens: a file of the run's checkout, in the pane of its files.
  const imageFiles = useMemo(() => (onOpenFile ? (path: string) => (inFilesPane(path, workspace) ? () => onOpenFile(path) : undefined) : undefined), [onOpenFile, workspace])

  // The messages on their way to the agent, from the box under the chat to the feed above it.
  // The prompt this page started the run with is on its way only until the run has ended.
  const { sending: shownSending, sendingAttachments, sentAt, onSending, waiting, queuedRows, queuedBusy, queuedRefused, onQueued, editInBox, giveBack } = useMessagesOnTheirWay(projectId, agentId, shown, window.turns, live === false && archived !== null && !feedLive, card?.status === 'stopped', card?.endedAt, live === false ? undefined : startedWith, picks?.attachments)
  // A question answered from its card hands the focus on to the box, for what the person says next.
  const focusBox = useRef<(() => void) | null>(null)
  // A run writes its prompt line once its coding agent begins. Until then its prompt, off its card,
  // is the chat's first row, after a reload and on a run stopped before it began too. Not while a
  // working run's replay is still coming: its log is not read yet, and its prompt alone was the
  // chat of a run just starting ("Starting <its coding agent> 12m 36s"), for the moment the replay took.
  const replaying = working && !replayed
  const standIn = card?.intent ?? startedWith
  // Nor over lines that start after the log's first: the prompt is before them.
  const standsIn = standIn !== undefined && window.from === 0 && !replaying && !(live !== false && startedWith !== undefined) && !shown.some(isPrompt)
  const startedAt = card?.startedAt
  const chat = useMemo<RunEvent[]>(
    () => (standsIn ? [{ kind: 'driver', event: { type: 'start', prompt: standIn }, ...(startedAt !== undefined ? { at: startedAt } : {}) }, ...shown] : shown),
    [standsIn, standIn, startedAt, shown],
  )
  // The agent works, or is about to: on a message just sent, or as its feed shows before the
  // agents poll does.
  const going = feedLive || shownSending !== undefined
  // Whether this agent kept its checkout (#737), as its host finds it: a failed/stopped run does, a
  // clean one had it removed when it finished. Its menu opens that folder. Read again as the run
  // starts or ends, and once its clean-up is done; not before the page knows which it is, as only an
  // ended run's is shown (a read then was asked again the moment the runs came in).
  const ownCheckout = useLoaded<string | null>(live === null ? null : () => onRunCheckout(projectId, agentId), null, [projectId, agentId, live, card?.saving === true])
  const hasWorktree = live === false && ownCheckout !== null
  // How the agent ended (#948), read once for the Resume offer below:
  // its events say it, and until they are read (or when they hold no ending) its card does, so
  // both are right from the first frame.
  // A message or an answer on its way ended no turn: the run goes on with it. Nor did a question
  // answered whose record still says it waits, the run's log showing its next turn going on: the
  // record says so a poll later.
  const answered = card?.status === 'waiting' && isAgentActive(shown) && agentOutcome(shown) === undefined && shown.some(event => event.kind === 'end' && event.waiting === true)
  const outcome = working || shownSending !== undefined || answered ? undefined : (agentOutcome(shown) ?? (card ? cardOutcome(card.status) : undefined))
  // Whether this run's own facts are in, so the bar shows them together: its log (for an ended
  // run; a running one streams it). Before then the bar names the run and nothing else, never
  // facts left from the run before. A run seen before is ready at once, from what was read last
  // time. A read that has not answered within a second holds the bar back no longer: the facts
  // that are in show then.
  // Which run the second has passed for: a flag would still be the last run's for a frame.
  const [waitedFor, setWaitedFor] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setWaitedFor(agentId), READY_WAIT_MS)
    return () => clearTimeout(timer)
  }, [agentId])
  const ready = working || waitedFor === agentId || archived !== null
  // Whether the feed shows this agent yet. On a first visit it would otherwise pass through what
  // each read still out has to say: "Waiting for the session to start…" while the list of agents
  // is unread, the live channel's events, "Loading agent…" while the archive is out, and only then
  // the archived log. It stays blank instead until the agent is known to run and its replay has
  // something to show, its archive has answered, or the second has passed, so it fills in one step.
  // Once it has shown this agent it keeps showing it: an agent that stops while watched keeps its
  // events on screen while the archive is read.
  const [settledFor, setSettledFor] = useState<string | null>(null)
  // Nor before the plugins are in, which draw its texts: on a page just loaded the feed came up
  // with its frame and no words (an empty message), then filled. Held back
  // the same second at most.
  const pluginsIn = useMountedModules().loaded || waitedFor === agentId
  const feedSettled = pluginsIn && (settledFor === agentId || (working && (!replaying || chat.length > 0 || shownSending !== undefined)) || archived !== null || waitedFor === agentId)
  useEffect(() => {
    if (feedSettled) setSettledFor(agentId)
  }, [feedSettled, agentId])

  // The run's pull request, the one its record names, as the list of runs marks it.
  const pr = useMemo(
    () => (card?.pr ? { ...card.pr, ...(card.prState ? { state: card.prState } : {}), ...(card.prTitle ? { title: card.prTitle } : {}), ...(card.prDiff ? { diff: card.prDiff } : {}), ...(card.prChecks ? { checks: card.prChecks } : {}), ...(card.prConflictsWith ? { conflictsWith: card.prConflictsWith } : {}) } : undefined),
    [card?.pr, card?.prState, card?.prTitle, card?.prDiff, card?.prChecks, card?.prConflictsWith],
  )
  // The run's state after its name. The list of runs already says how an ended run ended and
  // whether its pull request merged, as its row in the sidebar shows, so the bar says that from
  // the first frame and never waits for this page's own reads: waiting for them, a switch to a
  // merged run showed nothing, then "Done", then "Merged". Once the reads are in, the chat's own
  // events say a question waits or how the last turn ended. Its current request's, the newest it
  // opened: one merged before it is not.
  const merged = card !== undefined && currentPr(card)?.state === 'merged'
  // A question stays in the log until the run's next turn starts: its answer on the way, it is asked no more.
  const standing = ready
    ? shownStatus(live === null && !going ? null : going, feedLive && shownSending === undefined && pendingChoices(shown).length > 0, outcome, merged)
    : live === false && card
      ? shownStatus(false, false, cardOutcome(card.status), merged)
      : undefined
  // Working, its agent's turn over and idle on commands it left in the background: "In background" since then, not
  // working, nor waiting on the person. A message on its way wakes it.
  const idleSince = useMemo(() => (feedLive ? (backgroundSince(shown) ?? (backgroundWait(shown) !== undefined ? card?.backgroundSince : undefined)) : undefined), [feedLive, shown, card?.backgroundSince])
  const status = standing === 'running' && shownSending === undefined && idleSince !== undefined ? 'background' : standing
  // What the rows of the session's work are told: whether the run works, as its feed shows it (a
  // message just sent included: a turn that ends is ended at once, before the list of runs says
  // so), or has ended, and what the shell knows of it beside its work.
  const work = useMemo(
    () => {
      // The ones it opened before the one its record names now, each once and each a row of its own, oldest first.
      const earlierPrs = (card?.earlierPrs ?? []).filter(earlier => earlier.url !== pr?.url)
      return { projectId, agentId, working: going, ended: live === false && !going, saving: card?.saving === true, ...(projectName ? { projectName } : {}), ...(pr ? { pr } : {}), ...(earlierPrs.length > 0 ? { earlierPrs } : {}), ...(card?.copyPrs?.length ? { copyPrs: card.copyPrs } : {}) }
    },
    [projectId, agentId, live, going, card?.saving, projectName, pr, card?.earlierPrs, card?.copyPrs],
  )
  // The session's Activity panel: where it runs and with what, its context, what it does in the
  // background, and its changes, a row per repo with its next step.
  const listedProject = useProjects().find(one => one.id === projectId)
  const background = useMemo(() => (feedLive ? (backgroundWait(shown) ?? []) : []), [feedLive, shown])
  const finished = useMemo(() => (feedLive ? backgroundFinished(shown) : 0), [feedLive, shown])
  // The quota as it stands: the chat says it once, as it changes, and the panel keeps the figure.
  const quota = useMemo(() => quotaNow(linesRead), [linesRead])
  const subagents = useMemo(
    () =>
      callSubagents(shown)
        .filter(one => one.status === 'working')
        .map(one => ({ key: `call:${one.id}`, name: one.name ?? one.role ?? 'Subagent', ...(one.startedAt !== undefined ? { since: one.startedAt } : {}), ...(one.task !== undefined ? { task: one.task } : {}) })),
    [shown],
  )
  const openChanges = useOpenChanges()
  // The session's options as the record keeps them, the launcher's until it is there; and what its next message goes with.
  const options = card ? card.options : picks?.options
  const [next, setNext] = useNextOptions(projectId, agentId)
  // A message box under the chat: until the run's record or its feed says whether it works there is none, nor for a run another computer started.
  const hasBox = !(live === null && !feedLive) && !(card?.otherHost && card.host)
  // The meter's size is the Context the next message goes with (#2598), where the session takes one from here: the box's menu picks the same.
  const contextChoice = useMemo<ContextChoice | undefined>(() => {
    if (!hasBox) return undefined
    const pending = next?.['agent-driver']?.context
    return {
      // A record with none is of a run from before sessions were capped, which holds the full window.
      pick: options?.['agent-driver']?.context ?? 'full',
      ...(pending !== undefined ? { pending } : {}),
      ...(modelWindow !== undefined ? { window: modelWindow } : {}),
      onPick: (pick: ContextPick) => setNext(withContext(next ?? options ?? {}, pick)),
    }
  }, [hasBox, next, options, modelWindow, setNext])
  // What the person sent in the session, which ↑ and ↓ bring back into its box.
  const sentByPerson = useMemo(() => sentMessages(window), [window])
  const activity = (
    <OpenChanges.Provider value={openChanges}>
    <ActivityPanel
      runsOn={runsOn}
      runsOnIcon={host !== undefined ? HOST_ICON : Laptop}
      project={projectName ? { name: projectName, address: listedProject?.remote } : undefined}
      branch={branch}
      context={contextWindow !== undefined ? { used: card?.contextTokens ?? 0, size: contextWindow } : undefined}
      contextChoice={contextChoice}
      quota={quota}
      background={background}
      finished={finished}
      subagents={subagents}
      onOpenSubagent={onOpenSubagent}
      work={work}
    />
    </OpenChanges.Provider>
  )
  const { column } = useActivityPlace()
  // Its pull requests, as its row in the sidebar marks them: the labels under the box turn with it.
  // Read again as those fields change, not at each poll's new card.
  const prs = useMemo(() => runPrs(card ?? {}), [card?.pr, card?.prState, card?.prChecks, card?.prConflictsWith, card?.earlierPrs, card?.copyPrs]) // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(() => ({ projectId, agentId, working, prs }), [projectId, agentId, working, prs])
  // The step that waits, at the box: its label under the box, its card on it (NextStep).
  const step = useNextStep({ work, labels })
  // Where the session runs is the Activity panel's to say (its Environment). Under the box it is said
  // only when that is not this computer, which a person typing a message here should know.
  const runsElsewhere = (elsewhere || card?.otherHost === true) && (
    <RowSaid tip={`Runs on — ${runsOn}`}>
      <RunOnWords icon={host !== undefined ? HOST_ICON : Laptop} elsewhere label={runsOn} />
    </RowSaid>
  )

  return (
    <ChatPane
      {...(column ? { side: activity } : {})}
      top={
        <>
          <AgentActionBar
            projectId={projectId}
            agentId={agentId}
            events={linesRead}
            live={feedLive}
            label={label}
            naming={naming}
            retainedWorktree={hasWorktree}
            inFolder={worksInFolder(options)}
            onDeleted={onDeleted}
            onBack={onBack}
            expanded={open}
            onToggle={toggle}
            ready={ready}
            status={status}
            {...(status === 'background' && idleSince !== undefined ? { since: idleSince } : {})}
            resumeCommand={card?.resumeCommand}
            activity={<ActivityButton>{activity}</ActivityButton>}
          />
          {/* The always-available session-details strip: agent + spend (#322). What the run changed is
              in the Changes pane, not here. */}
          {open && <AgentDetails events={linesRead} card={card} {...(pr ? { pr } : {})} />}
          {notices.map(({ View: Notice, id, package: pkg }) => (
            <ModuleSlot key={`${pkg}/${id}`} package={pkg} label="run notice">
              <Notice projectId={projectId} agentId={agentId} working={working} {...(host !== undefined ? { host } : {})} />
            </ModuleSlot>
          ))}
          {lost && <LostStreamNotice />}
        </>
      }
      bottom={
        <>
          {/* Why a step's press was refused, above the message box; the step itself is at the box (NextStep). */}
          {step.refused}
          {/* Until the run's record or its feed says whether it works, no box: it would say an ended run's words. */}
          {live === null && !feedLive ? null : card?.otherHost && card.host ? (
            // A run another computer started is only read here: a
            // message would continue it on this computer, under its id, with this computer's
            // logins and none of its conversation.
            <div className="@container mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
              <p role="note" className="rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">
                {`This run is on ${card.host}. Continue it there.`}
              </p>
            </div>
          ) : (
          <AgentComposer
            projectId={projectId}
            agentId={agentId}
            // Working from the moment a message continues it, before its feed or the list of runs says so: a ⌘Enter
            // then queues, as it does while it works, and is never sent as a message that answers its question.
            live={going}
            asked={outcome?.waiting === true}
            files={files}
            onContinued={onContinued}
            onSending={onSending}
            onQueued={onQueued}
            editInBox={editInBox}
            giveBack={giveBack}
            focusBox={focusBox}
            // How full the context is, a ring at the right of the row under the box while the session works. On one
            // that does not, a ring standing still there read as a spinner that never stopped: the Activity panel says it.
            {...(going && contextWindow !== undefined ? { context: <ContextCircle used={card?.contextTokens ?? 0} size={contextWindow} /> } : {})}
            contextSet={contextSet}
            // A card with no level has none: a message may have taken it away.
            publish={card ? card.publish : picks?.publish}
            ranOn={runsElsewhere}
            // Its rows open the Changes of their repo, as the Activity panel's do.
            step={{ label: step.label, card: <OpenChanges.Provider value={openChanges}>{step.card}</OpenChanges.Provider> }}
            // The messages queued for after the turn, right on the box: under the pull request's bar, as Claude Code on the web keeps them.
            overBox={<QueuedBar messages={queuedRows} busy={queuedBusy} refused={queuedRefused} />}
            // The options as the record keeps them; the launcher's until it is there.
            options={options}
            codingAccount={card?.codingAccount}
            under={card?.under?.map(project => project.id)}
            sent={sentByPerson}
          />
          )}
        </>
      }
    >
      {/* Nothing to show yet is not the same thing in both states: a live run is waiting for its
          first event, a finished one is still reading its log. */}
      {!feedSettled ? null : live !== true && archived === null && shown.length === 0 ? (
        <ChatNote>Loading agent…</ChatNote>
      ) : replaying && shown.length === 0 && shownSending === undefined ? (
        // A working run's log is replayed whole before it shows (`use-live-events.ts`): never its
        // first turn as if it were going on while the rest is on its way.
        <ChatNote>Loading session…</ChatNote>
      ) : (
        // A finished log is static, so it does not follow new output; it opens at the end, where
        // the outcome, the final spend and the last changes are (#948). "Live" for the scroll
        // contract is the feed's own state, not the agents poll (#1460): a resumed session streams
        // its new leg up to two seconds before `live` flips, and entering follow mode with the
        // first streamed row absorbs the continuation one event at a time instead of jolting the
        // scroller when the poll lands.
        //
        // Keyed by the run, as the rest of the page is not: what was opened in one agent's chat (its
        // turns, a run of its steps) is not open in the next one's, and each chat
        // opens at its own place, not where the one before was left.
        <RunChat projectId={projectId} agentId={agentId} working={working} issueLinks={issueLinks} onOpenFile={onOpenFile} imageFiles={imageFiles} onOpenChange={onOpenChange} checkout={workspace} calls={ranOn?.calls}>
        <AgentFeed
          key={agentId}
          events={chat}
          before={window}
          onOlder={older}
          onReadBack={readBack}
          loadingOlder={loadingOlder}
          projectId={projectId}
          agentId={agentId}
          // Not known until the run's card is listed.
          person={card === undefined ? null : card.options?.caller?.login}
          // A question's answer goes on with the run as a message does: on its way in the chat, and the shell is told.
          onSaid={said => {
            onSending(said)
            onContinued?.(said)
          }}
          focusNext={() => focusBox.current?.()}
          writing={feedLive ? writing : ''}
          thinking={feedLive ? thinking : ''}
          {...(shownSending !== undefined ? { sending: shownSending, sendingAttachments } : {})}
          {...(sentAt !== undefined ? { sendingAt: sentAt } : {})}
          working={feedLive || shownSending !== undefined}
          queued={waiting}
          {...(feedLive ? {} : { openAt: 'end' as const, emptyLabel: 'This agent has no events.' })}
          // A message just sent to an ended agent: the chat follows its end from the send on, not
          // only once the agent's own line arrives, by which time the chat had grown past the view.
          {...(going ? {} : { stick: false })}
          setup={setup}
          onOpenSubagent={onOpenSubagent}
          onOpenScreen={onOpenScreen}
        />
        </RunChat>
      )}
    </ChatPane>
  )
}

/**
 * What the rows of a run's chat are given of the run: where `#12` leads (`issueLinks`), what opens a file a step or an
 * image names, or a change, its checkout, how its coding agent says its calls, and the reads of what its calls hold back.
 */
function RunChat({ projectId, agentId, working, issueLinks, onOpenFile, imageFiles, onOpenChange, checkout, calls, children }: {
  projectId: string
  agentId: string
  working: boolean
  issueLinks: ((number: number) => string | undefined) | undefined
  onOpenFile: ((path: string) => void) | undefined
  imageFiles: ((path: string) => (() => void) | undefined) | undefined
  onOpenChange: ((path: string) => void) | undefined
  checkout: string | undefined
  calls: AgentCalls | undefined
  children: ReactNode
}) {
  return (
    <IssueLinks.Provider value={issueLinks}>
      <OpenFile.Provider value={onOpenFile}>
        <ImageFiles.Provider value={imageFiles}>
          <OpenChange.Provider value={onOpenChange}>
            <Checkout.Provider value={checkout}>
              <RunCalls.Provider value={calls}>
                <CallRun.Provider value={useMemo(() => ({ projectId, agentId, working }), [projectId, agentId, working])}>
                  <CallDetailsOf projectId={projectId} agentId={agentId}>
                    {children}
                  </CallDetailsOf>
                </CallRun.Provider>
              </RunCalls.Provider>
            </Checkout.Provider>
          </OpenChange.Provider>
        </ImageFiles.Provider>
      </OpenFile.Provider>
    </IssueLinks.Provider>
  )
}

/** Where `#<number>` in the chat of the project `projectId` leads, as the modules that link its references say; none where no module links them. */
function useIssueLinks(projectId: string): ((number: number) => string | undefined) | undefined {
  const references = useOptionsAt('chat.references', projectId)
  const listed = useProjects().find(project => project.id === projectId)
  const remote = listed?.remote
  const name = listed?.name
  return useMemo(() => {
    if (name === undefined || references.length === 0) return undefined
    const project = { id: projectId, name, ...(remote !== undefined ? { remote } : {}) }
    return (number: number) => references.map(({ option }) => option.issue(project, number)).find(page => page !== undefined)
  }, [references, projectId, name, remote])
}

/** The options with how much conversation the session holds set to `pick`. */
function withContext(options: RunOptions, pick: ContextPick): RunOptions {
  return { ...options, 'agent-driver': { ...options['agent-driver'], context: pick } }
}
