import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react'
import type { AgentMeta } from '../../src/index.js'
import type { RunEvent } from '@openagt/hooks'
import { useLoaded } from '../lib/use-async.js'
import { agentOutcome, cardOutcome, pendingChoices, shownStatus } from '../lib/live-state.js'
import { personAsked } from '../../src/asks-person.js'
import { useAgentFeed } from '../lib/use-agent-feed.js'
import { AgentActionBar } from './AgentActionBar.js'
import { SessionRow } from './SessionRow.js'
import type { StartPicks } from '../lib/started-from.js'
import type { ContextSet } from '../lib/use-context-set.js'
import { AgentComposer, type GiveBack, type QueuedMessage } from './AgentComposer.js'
import { QueuedBar, type QueuedRow } from './QueuedBar.js'
import { sendNow, withdrawMessage } from '../rpc/control.js'
import { onRunCheckout } from '../rpc/reads.js'
import { backgroundFinished, backgroundWait, quotaNow, type WaitingMessage } from './EventList.js'
import { ViewsAt, useOptionsAt } from './Places.js'
import { useAction } from '../lib/use-action.js'
import { keepSending, keepWaiting, keptSending, keptWaiting, onKeptWaiting } from '../lib/draft-handoff.js'
import { AgentFeed } from './AgentFeed.js'
import { ImageFiles, IssueLinks } from '../lib/markdown-links.js'
import { inCheckout } from '../lib/file-edits.js'
import { useProjects } from '../lib/shell-projects.js'
import { Checkout, OpenChange, OpenFile, RunCalls } from './ToolCalls.js'
import { ChatNote, ChatPane } from './ChatPane.js'
import { LostStreamNotice } from './LostStreamNotice.js'
import { ModuleSlot } from './ModulePageView.js'
import { useMountedModules } from '../lib/use-modules.js'
import { AgentDetails, type AgentDetailsCard } from './AgentDetails.js'
import { usePaneOpeners } from '../lib/reveal.js'
import { agentOf, cappedWindow, modelContextWindow, useAgents } from '../lib/agents.js'
import { ContextCircle } from './ContextCircle.js'
import { hostOf, useRunHosts } from '../lib/run-hosts.js'
import { HOST_ICON, THIS_MACHINE } from './RunOnMenu.js'
import { ActivityButton, ActivityPanel, useActivityPlace } from './ActivityPanel.js'
import { NextStepLine } from './NextStepLine.js'
import { OpenChanges } from './WorkRow.js'
import { useOpenChanges } from './Panes.js'
import { callSubagents } from '../lib/subagents.js'
import { runPrs } from '../lib/pr-marks.js'
import { sentMessages } from '../lib/sent-messages.js'
import { queuedInLog } from '../lib/queued-log.js'
import { CallDetailsOf } from '../lib/call-details.js'
import { NO_WINDOW, type LogWindow } from '../../src/client.js'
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
/** How long a message stays shown once its run's record says the run went on and ended without it: the lines of a leg that began on it may come after that record. */
const QUEUED_UNREAD_MS = 5_000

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
  card?: (AgentDetailsCard & Pick<AgentMeta, 'status' | 'intent' | 'saving' | 'workspace' | 'resumeCommand' | 'branch' | 'base' | 'host' | 'otherHost' | 'publish' | 'earlierPrs' | 'copyPrs' | 'pr' | 'prState' | 'prTitle' | 'prDiff' | 'options' | 'codingAccount'> & Partial<Pick<AgentMeta, 'endedAt' | 'updatedAt'>>) | undefined
  /** What the launcher said about this run as it started it: shown until the run's record says it. */
  picks?: StartPicks | undefined
  /** The session's own name — the same label the rail shows (#1030). It leads the action bar as
   * the stable identity, so the branch renaming itself near the end of an agent (#736) reads as a
   * detail changing rather than the whole view changing. */
  label?: string | undefined
  /** The name is still being made, so the bar holds its place and shows it letter by letter. */
  naming?: boolean | undefined
  /** The session's project, said in the row above the message box. */
  projectName?: string | null | undefined
  /** Where the agent executes: a host beside this computer's, by its id (`run.host`: a CI runner's, Claude Code on the web's `web`); none, or `local`, for this computer's. */
  target?: string | undefined
  /** The host a run just started goes to, by its name, until its card says where it runs: the row above the message box says it. */
  startedOn?: string | undefined
  files: string[]
  /** The live channel's health (#948) — surfaced as a banner under the top bar. */
  lost?: boolean
  /** The message the agent is writing, as far as it has got: shown after the feed while it runs. */
  writing?: string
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
  const whole = useMemo(() => (window.earlier.length > 0 ? [...window.earlier, ...shown] : shown), [window.earlier, shown])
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
  const contextWindow = cappedWindow(card?.contextWindow ?? modelContextWindow(ranOn, model), card?.contextCap)
  // Where the agent runs, for the row above the message box: a host by its own name. A run another
  // computer started is named by that computer: it did not run here.
  const host = hostOf(target)
  const hosts = useRunHosts(host !== undefined ? projectId : null)
  const runsOn = startedOn ?? (host !== undefined ? (hosts.find(one => one.id === host)?.label ?? 'Another host') : card?.otherHost && card.host ? card.host : THIS_MACHINE)
  const [open, setOpen] = useState(false)
  // What the installed modules add to this run's page: a strip above the chat: a host's word on a run it runs, say where the run is.
  const notices = useMountedModules().views['chat.notice'].filter(notice => notice.projects.includes(projectId))
  // What a row of the chat opens in a pane beside it: a changed file, a file a step names
  // ("Read index.html"), a live screen, a subagent.
  const { onOpenChange, onOpenFile, onOpenScreen, onOpenSubagent } = usePaneOpeners(projectId, agentId)
  const toggle = useCallback(() => setOpen(o => !o), [])
  // What the file of an image a reply shows opens: a file of the run's checkout, in the pane of its files.
  const imageFiles = useMemo(() => (onOpenFile ? (path: string) => (inCheckout(path, workspace).startsWith('/') ? undefined : () => onOpenFile(path)) : undefined), [onOpenFile, workspace])

  // The messages on their way to the agent, from the box under the chat to the feed above it.
  // The prompt this page started the run with is on its way only until the run has ended.
  const { sending: shownSending, sendingImages, sentAt, onSending, waiting, queuedRows, queuedBusy, queuedRefused, onQueued, editInBox, giveBack } = useMessagesOnTheirWay(projectId, agentId, shown, window.turns, live === false && archived !== null && !feedLive, card?.status === 'stopped', card?.endedAt, live === false ? undefined : startedWith, picks?.images)
  // A question answered from its card hands the focus on to the box, for what the person says next.
  const focusBox = useRef<(() => void) | null>(null)
  // A run writes its prompt line once its coding agent begins. Until then its prompt, off its card,
  // is the chat's first row, after a reload and on a run stopped before it began too. Not while a
  // working run's replay is still coming: its log is not read yet, and its prompt alone was the
  // chat of a run just starting ("Starting <its coding agent> 12m 36s"), for the moment the replay took.
  const replaying = working && !replayed
  const standIn = card?.intent ?? startedWith
  // Nor over lines that start after the log's first: the prompt is before them.
  const standsIn = standIn !== undefined && window.from === 0 && !replaying && !(live !== false && startedWith !== undefined) && !shown.some(e => e.kind === 'driver' && e.event.type === 'start')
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
  const outcome = working ? undefined : (agentOutcome(shown) ?? (card ? cardOutcome(card.status) : undefined))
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
    () => (card?.pr ? { ...card.pr, ...(card.prState ? { state: card.prState } : {}), ...(card.prTitle ? { title: card.prTitle } : {}), ...(card.prDiff ? { diff: card.prDiff } : {}) } : undefined),
    [card?.pr, card?.prState, card?.prTitle, card?.prDiff],
  )
  // The run's state after its name. The list of runs already says how an ended run ended and
  // whether its pull request merged, as its row in the sidebar shows, so the bar says that from
  // the first frame and never waits for this page's own reads: waiting for them, a switch to a
  // merged run showed nothing, then "Done", then "Merged". Once the reads are in, the chat's own
  // events say a question waits or how the last turn ended.
  const merged = pr?.state === 'merged' || card?.prState === 'merged'
  const status = ready
    ? shownStatus(live === null && !feedLive ? null : feedLive, feedLive && (pendingChoices(shown).length > 0 || personAsked(shown) !== undefined), outcome, merged)
    : live === false && card
      ? shownStatus(false, false, cardOutcome(card.status), card.prState === 'merged')
      : undefined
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
  const quota = useMemo(() => quotaNow(whole), [whole])
  const subagents = useMemo(
    () =>
      callSubagents(shown)
        .filter(one => one.status === 'working')
        .map(one => ({ key: `call:${one.id}`, name: one.name ?? one.role ?? 'Subagent', ...(one.startedAt !== undefined ? { since: one.startedAt } : {}), ...(one.task !== undefined ? { task: one.task } : {}) })),
    [shown],
  )
  const openChanges = useOpenChanges()
  // What the person sent in the session, which ↑ and ↓ bring back into its box.
  const sent = useMemo(() => sentMessages(window), [window])
  const activity = (
    <OpenChanges.Provider value={openChanges}>
    <ActivityPanel
      runsOn={runsOn}
      runsOnIcon={host !== undefined ? HOST_ICON : Laptop}
      project={projectName ? { name: projectName, address: listedProject?.remote } : undefined}
      branch={branch}
      context={contextWindow !== undefined ? { used: card?.contextTokens ?? 0, size: contextWindow } : undefined}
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
  // Where the session runs, right above the message box. It is there whatever stands in the box's place.
  // Its pull requests, as its row in the sidebar marks them: the labels above the box turn with it.
  const prs = useMemo(
    () => runPrs({ ...(card?.pr ? { pr: card.pr } : {}), ...(card?.prState ? { prState: card.prState } : {}), ...(card?.earlierPrs ? { earlierPrs: card.earlierPrs } : {}), ...(card?.copyPrs ? { copyPrs: card.copyPrs } : {}) }),
    [card?.pr, card?.prState, card?.earlierPrs, card?.copyPrs],
  )
  const row = (
    <SessionRow
      runsOn={runsOn}
      target={target}
      elsewhere={elsewhere || card?.otherHost === true}
      run={{ projectId, agentId, working, prs }}
    />
  )

  return (
    <ChatPane
      {...(column ? { side: activity } : {})}
      top={
        <>
          <AgentActionBar
            projectId={projectId}
            agentId={agentId}
            events={whole}
            live={feedLive}
            label={label}
            naming={naming}
            retainedWorktree={hasWorktree}
            onDeleted={onDeleted}
            onBack={onBack}
            expanded={open}
            onToggle={toggle}
            ready={ready}
            status={status}
            resumeCommand={card?.resumeCommand}
            activity={<ActivityButton>{activity}</ActivityButton>}
          />
          {/* The always-available session-details strip: agent + spend (#322). What the run changed is
              in the Changes pane, not here. */}
          {open && <AgentDetails events={whole} card={card} {...(pr ? { pr } : {})} />}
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
          {/* The first step waiting among the session's repos, above the message box; all of them are in the Activity panel. */}
          <OpenChanges.Provider value={openChanges}>
            <NextStepLine work={work} />
          </OpenChanges.Provider>
          {/* Until the run's record or its feed says whether it works, no box: it would say an ended run's words. */}
          {live === null && !feedLive ? null : card?.otherHost && card.host ? (
            // A run another computer started is only read here: a
            // message would continue it on this computer, under its id, with this computer's
            // logins and none of its conversation.
            <div className="@container mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
              {row}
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
            row={row}
            // The messages queued for after the turn, right on the box: under the pull request's bar, as Claude Code on the web keeps them.
            overBox={<QueuedBar messages={queuedRows} busy={queuedBusy} refused={queuedRefused} />}
            // The options as the record keeps them; the launcher's until it is there.
            options={card ? card.options : picks?.options}
            codingAccount={card?.codingAccount}
            sent={sent}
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
        <IssueLinks.Provider value={issueLinks}>
        <OpenFile.Provider value={onOpenFile}>
        <ImageFiles.Provider value={imageFiles}>
        <OpenChange.Provider value={onOpenChange}>
        <Checkout.Provider value={workspace}>
        <RunCalls.Provider value={ranOn?.calls}>
        <CallDetailsOf projectId={projectId} agentId={agentId}>
        <AgentFeed
          key={agentId}
          events={chat}
          before={window}
          onOlder={older}
          onReadBack={readBack}
          loadingOlder={loadingOlder}
          projectId={projectId}
          agentId={agentId}
          person={card?.options?.caller?.login}
          onSaid={onSending}
          focusNext={() => focusBox.current?.()}
          writing={feedLive ? writing : ''}
          {...(shownSending !== undefined ? { sending: shownSending, sendingImages } : {})}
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
        </CallDetailsOf>
        </RunCalls.Provider>
        </Checkout.Provider>
        </OpenChange.Provider>
        </ImageFiles.Provider>
        </OpenFile.Provider>
        </IssueLinks.Provider>
      )}
    </ChatPane>
  )
}

/** A message sent to a working agent, with how many prompts its log held then: a later prompt of its text is it, read. */
type Queued = QueuedMessage & { prompts: number }
/** A message sent to continue an ended run: how many prompts the run had then, when its record said it ended then, and when it was sent. */
type Sending = { text: string; images?: string[]; prompts: number; endedAt: string | null; at: string }

function onVisibilityChange(changed: () => void): () => void {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/**
 * The messages on their way to an agent, shown in its feed until the agent's own line of each
 * arrives: the one just sent to the ended agent (`sending`, which `onSending` sets), or the prompt
 * this page just started it with; and the ones sent while it works that it has not read yet
 * (`waiting`, which `onQueued` adds to).
 */
function useMessagesOnTheirWay(
  projectId: string,
  agentId: string,
  shown: readonly RunEvent[],
  /** How many prompts the run's log holds before the lines shown. */
  turnsBefore: number,
  /** The run is known to have ended: the list of runs says so and its feed is in. */
  ended: boolean,
  /** Its record says it was stopped: what it had not read, it never will. A failed leg's process still sends its inbox as the next turn. */
  stopped: boolean,
  /** When its record says it last ended. */
  endedAt: string | undefined,
  startedWith: string | undefined,
  /** The images this page just started the agent with. */
  startedImages: string[] | undefined,
): {
  sending: string | undefined
  /** The images that message goes with. */
  sendingImages: string[] | undefined
  /** When that message was sent. */
  sentAt: string | undefined
  onSending: (text: string | null, images?: string[]) => void
  waiting: WaitingMessage[]
  /** The messages queued for after the turn, as the bar over the box shows them; a send now of one is on its way; why the run refused it. */
  queuedRows: QueuedRow[]
  queuedBusy: boolean
  queuedRefused: string | undefined
  onQueued: (message: QueuedMessage) => void
  /** Set by the composer to what puts a text back in its box: Cancel and edit on a waiting message. */
  editInBox: MutableRefObject<((text: string, images?: string[]) => void) | null>
  /** Set by the composer to what hands its box the messages the run never sent, with their images, and why. */
  giveBack: MutableRefObject<GiveBack | null>
} {
  // The message just sent to an ended run, shown at the end of the feed until its own prompt line
  // arrives: the continuation writes that line only once its coding agent answers, seconds later.
  // Kept per run in this browser, as the waiting ones are, so a reload shows it too.
  const [sent, setSent] = useState(() => ({ run: agentId, message: keptSending<Sending>(agentId) }))
  const sending = sent.run === agentId ? sent.message : keptSending<Sending>(agentId)
  const setSending = useCallback((message: Sending | null) => setSent({ run: agentId, message }), [agentId])
  useEffect(() => {
    if (sent.run === agentId) keepSending(agentId, sent.message)
  }, [sent, agentId])
  // Counted in the whole log: the lines shown are its end, and more of it is shown on a scroll up.
  const prompts = turnsBefore + shown.filter(e => e.kind === 'driver' && e.event.type === 'start').length
  useEffect(() => {
    if (sending && prompts > sending.prompts) setSending(null)
  }, [sending, prompts, setSending])
  const onSending = useCallback(
    (text: string | null, images?: string[]) => setSending(text === null ? null : { text, ...(images !== undefined && images.length > 0 ? { images } : {}), prompts, endedAt: endedAt ?? null, at: new Date().toISOString() }),
    [prompts, endedAt, setSending],
  )
  // The messages sent while the agent works that it has not read yet, each shown waiting until the
  // agent reads it: at its next step, where its `steered` line lands, or, sent for later or not
  // taken in time, as the prompt of its next turn. A turn that ended without reading one is no
  // reason to hand it back: its run goes on with it as soon as it can, as with one queued for after
  // the turn, and it waits shown until then. Only a run that will not send it gives its words back
  // to the box: one the person stopped, or one that went on and ended again without it. Kept per run in
  // this browser, so a visit or a reload shows them too, until the run's events say they are read,
  // and each tab open on the run takes the list another tab keeps, so a send there adds to it.
  const [kept, setKept] = useState(() => ({ run: agentId, messages: keptWaiting<Queued>(agentId) }))
  const queued = kept.run === agentId ? kept.messages : keptWaiting<Queued>(agentId)
  const setQueued = useCallback(
    (next: (was: Queued[]) => Queued[]) => setKept(was => ({ run: agentId, messages: next(was.run === agentId ? was.messages : keptWaiting<Queued>(agentId)) })),
    [agentId],
  )
  useEffect(() => {
    if (kept.run === agentId) keepWaiting(agentId, kept.messages)
  }, [kept, agentId])
  useEffect(() => onKeptWaiting<Queued>(agentId, messages => setKept({ run: agentId, messages })), [agentId])
  const isRead = useMemo(() => {
    const steered = new Set(shown.flatMap(e => (e.kind === 'driver' && e.event.type === 'steered' && e.event.id !== undefined ? [e.event.id] : [])))
    const starts = shown.flatMap(e => (e.kind === 'driver' && e.event.type === 'start' ? [e.event.prompt] : []))
    return (message: Queued) => steered.has(message.id) || starts.slice(Math.max(0, message.prompts - turnsBefore)).includes(message.text)
  }, [shown, turnsBefore])
  const unread = queued.filter(message => !isRead(message))
  useEffect(() => {
    if (unread.length !== queued.length) setQueued(() => unread)
  }, [unread.length, queued.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const giveBack = useRef<GiveBack | null>(null)
  const unreadNow = useRef(queued)
  unreadNow.current = queued
  // With the session open in two tabs, the words go to the one the person looks at.
  const onScreen = useSyncExternalStore(onVisibilityChange, () => document.visibilityState !== 'hidden', () => true)
  // How many of the run's legs ended after each count of prompts: the leg a message was sent to ends once after
  // the prompts it had then; a second end with no prompt since is a leg that went on, or tried to, without it.
  const ends = useMemo(() => {
    const after = new Map<number, number>()
    let count = turnsBefore
    for (const e of shown) {
      if (e.kind === 'driver' && e.event.type === 'start') count++
      else if (e.kind === 'end') after.set(count, (after.get(count) ?? 0) + 1)
    }
    return after
  }, [shown, turnsBefore])
  // Once the run no longer works: a stopped run sends nothing it had not read. Else a message with a turn begun after it
  // was sent was taken, by its words or not, and is never handed back as not sent: the person sent it once. One the run
  // went on without goes back to the box, said why.
  const fateOf = useCallback(
    (message: Queued, promptsThen: number, endsThen: ReadonlyMap<number, number>): 'taken' | 'stopped' | 'failed' | 'waits' => {
      if (stopped) return 'stopped'
      if (promptsThen > message.prompts) return 'taken'
      return (endsThen.get(message.prompts) ?? 0) >= 2 ? 'failed' : 'waits'
    },
    [stopped],
  )
  const promptsNow = useRef(prompts)
  promptsNow.current = prompts
  const endsNow = useRef(ends)
  endsNow.current = ends
  const settled = ended ? queued.filter(message => fateOf(message, prompts, ends) !== 'waits').length : 0
  useEffect(() => {
    if (settled === 0 || !onScreen) return
    const timer = setTimeout(
      () => {
        const fates = new Map(unreadNow.current.map(message => [message.id, fateOf(message, promptsNow.current, endsNow.current)]))
        const lost = unreadNow.current.filter(message => fates.get(message.id) === 'stopped' || fates.get(message.id) === 'failed')
        if (lost.length > 0) giveBack.current?.(lost.map(message => message.text).join('\n\n'), lost.flatMap(message => message.images ?? []), stopped ? 'stopped' : 'failed')
        setQueued(was => was.filter(message => (fates.get(message.id) ?? 'waits') === 'waits'))
      },
      stopped ? 0 : QUEUED_UNREAD_MS,
    )
    return () => clearTimeout(timer)
  }, [settled, stopped, onScreen, fateOf, setQueued])
  // A run whose record ended again since the message was sent, and whose feed shows no prompt of it
  // five seconds on, as for the messages waiting above, never began on it: its words go back to the box.
  // The record can end before this page reads the lines of the leg that began on it. Again, not
  // later: the record's times are the daemon's clock, and this browser's may be another device's.
  useEffect(() => {
    if (!sending || endedAt === undefined || endedAt === sending.endedAt || !ended || !onScreen) return
    const timer = setTimeout(() => {
      // A turn begun since it was sent began on it: it went, whatever the feed matched it by.
      if (promptsNow.current <= sending.prompts) giveBack.current?.(sending.text, sending.images, stopped ? 'stopped' : 'failed')
      setSending(null)
    }, QUEUED_UNREAD_MS)
    return () => clearTimeout(timer)
  }, [sending, endedAt, ended, stopped, onScreen, setSending])
  const onQueued = useCallback((message: QueuedMessage) => setQueued(was => [...was, { ...message, prompts }]), [setQueued, prompts])
  // Cancel and edit puts the message back in the box; the composer says how.
  const editInBox = useRef<((text: string, images?: string[]) => void) | null>(null)
  // Take a message back from the run; edited, it goes back into the box.
  const takeBack = (message: Queued, edit: boolean) => {
    setQueued(was => was.filter(other => other.id !== message.id))
    void withdrawMessage(projectId, agentId, message.id)
    if (edit) editInBox.current?.(message.text, message.images)
  }
  // The messages sent with Enter are in the chat. Send now has the run read every one it has not yet at
  // once: one press, under the last of them, which says how it went, in that run.
  const now = useAction(agentId)
  const inChat = unread.filter(message => !message.later)
  const last = inChat.at(-1)?.id
  // Its turn over unread, it is the prompt the run goes on with: no step is left to hurry it to.
  const next = ended && !stopped
  const waiting: WaitingMessage[] = inChat.map(message => ({
    id: message.id,
    text: message.text,
    ...(message.images !== undefined ? { images: message.images } : {}),
    ...(next ? { next } : message.id === last ? { onSendNow: () => void now.run(() => sendNow(projectId, agentId), 'Could not send it now.'), sendingNow: now.busy, refused: now.error ?? undefined } : {}),
    onEdit: () => takeBack(message, true),
  }))
  // The ones queued for after the turn are in the bar over the box (`QueuedBar.tsx`): the ones the run's log says
  // it holds, wherever they were queued from (another device, a check of the project's: GitHub's comments), and
  // the ones this page queued with ⌘Enter that the log has not said yet. A send now of one has the run hand it to
  // the agent at its next step; this page's own then waits in the chat as the others do until it is read.
  const queuedNow = useAction(`${agentId}:queued`)
  const logged = useMemo(() => queuedInLog(shown), [shown])
  // Taken back or sent from this page: gone from the bar at once, not when the log says so a moment later.
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => setHandled(new Set()), [agentId])
  const handle = (id: string) => setHandled(was => new Set([...was, id]))
  const ownRows: QueuedRow[] = unread
    .filter(message => message.later && !logged.said.has(message.id))
    .map(message => ({
      id: message.id,
      text: message.text,
      onSendNow: () =>
        void queuedNow.run(() => sendNow(projectId, agentId, message.id), 'Could not send it now.').then(done => {
          if (done.ok) setQueued(was => was.map(other => (other.id === message.id ? { ...other, later: false } : other)))
        }),
      onEdit: () => takeBack(message, true),
      onRemove: () => takeBack(message, false),
    }))
  const loggedRows: QueuedRow[] = logged.queued
    .filter(message => !handled.has(message.id))
    .map(message => {
      const own = queued.find(other => other.id === message.id)
      return {
        id: message.id,
        text: message.text,
        onSendNow: () =>
          void queuedNow.run(() => sendNow(projectId, agentId, message.id), 'Could not send it now.').then(done => {
            if (!done.ok) return
            handle(message.id)
            if (own) setQueued(was => was.map(other => (other.id === message.id ? { ...other, later: false } : other)))
          }),
        onEdit: () => {
          handle(message.id)
          if (own) takeBack(own, true)
          else {
            void withdrawMessage(projectId, agentId, message.id)
            editInBox.current?.(message.text, message.images)
          }
        },
        onRemove: () => {
          handle(message.id)
          if (own) takeBack(own, false)
          else void withdrawMessage(projectId, agentId, message.id)
        },
      }
    })
  const queuedRows = [...loggedRows, ...ownRows]
  return {
    // A run just started writes its prompt line only once its record is saved and its checkout made.
    // Told apart from the prompts in the same draw that brings the prompt's line, not an effect
    // later: for that one frame the message was in the chat twice.
    sending: (sending && prompts <= sending.prompts ? sending.text : undefined) ?? (startedWith && prompts === 0 ? startedWith : undefined),
    sendingImages: sending && prompts <= sending.prompts ? sending.images : startedWith && prompts === 0 ? startedImages : undefined,
    sentAt: sending && prompts <= sending.prompts ? sending.at : undefined,
    onSending,
    waiting,
    queuedRows,
    queuedBusy: queuedNow.busy,
    queuedRefused: queuedNow.error ?? undefined,
    onQueued,
    editInBox,
    giveBack,
  }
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
