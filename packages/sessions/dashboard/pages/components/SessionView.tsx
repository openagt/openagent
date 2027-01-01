import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ImageFiles, IssueLinks, needState, useLoaded, useOptionsAt, useProjects, useWaiting } from '@openagt/ui/module'
import { ChatNote, ChatPane, useMountedModules, type StartPicks } from '@openagt/ui/module/sessions'
import { isPrompt, NO_WINDOW, pendingChoices } from '../../../src/browser.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { ContextPick, SessionOptions } from '../../../src/session-options.js'
import type { SessionMeta } from '../../../src/rows/row.js'
import { agentOf, cappedWindow, modelContextWindow, sessionState, useAgents, sessionPrs, OpenChanges } from '@openagt/sessions/parts'
import { inFilesPane } from '../lib/file-edits.js'
import { worksInFolder } from '@openagt/sessions/browser'
import type { AgentCalls } from '@openagt/agent-driver/browser'
import { agentOutcome, cardOutcome, isAgentActive, shownStatus } from '../lib/live-state.js'
import { useSessionFeed } from '../lib/use-session-feed.js'
import { SessionActionBar } from './SessionActionBar.js'
import type { ContextSet } from '../lib/use-context-set.js'
import { SessionComposer } from './SessionComposer.js'
import { QueuedBar } from './QueuedBar.js'
import { backgroundFinished, backgroundSince, backgroundWait, usageLimitNow } from '../lib/session-log.js'
import { useMessagesOnTheirWay } from '../lib/use-messages-on-their-way.js'
import { SessionFeed } from './SessionFeed.js'
import { CallSession, Checkout, OpenChange, OpenFile, SessionCalls } from './ToolCalls.js'
import { LostStreamNotice } from './LostStreamNotice.js'
import { SessionDetails, type SessionDetailsCard } from './SessionDetails.js'
import { usePaneOpeners } from '../lib/reveal.js'
import { useNextOptions } from '../lib/next-options.js'
import type { ContextChoice } from './ContextCaps.js'
import { ContextCircle } from './ContextCircle.js'
import { ActivityButton, ActivityPanel, useActivityPlace } from './ActivityPanel.js'
import { useNextStep } from './NextStep.js'
import { useOpenChanges } from './Panes.js'
import { callSubagents } from '../lib/subagents.js'
import { sentMessages } from '../lib/sent-messages.js'
import { CallDetailsOf } from '../lib/call-details.js'
import { projectSessions } from '../../parts/server.js'
import { LimitNotice } from '../../LimitNotice.js'

// One session's view, whether it is running or finished (#1026).
//
// This used to be two components — SessionLive and SessionReplay — and the page swapped one for the other
// the instant an agent's status flipped. Everything remounted at once: the action bar blanked while
// its git read went out again, the output was replaced by "Loading session…" while the archived
// log was fetched, the agent overview disappeared, and the composer was rebuilt. A session ending is
// the moment you are most likely to be reading it, and the whole page flinched.
//
// So the frame is stable and only its contents change: the same bar, feed and composer stay
// mounted, and `live` decides what they say. The log is the same log — while the agent is live it
// arrives over the channel, and once it ends the archived copy is read and swapped in behind the
// events already on screen.
/** How long the bar waits for the session's own reads before it shows the facts that are in. */
const READY_WAIT_MS = 1_000

export function SessionView({
  projectId,
  sessionId,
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
  sessionId: string
  /** The live channel's events for this agent — all there is while it runs. */
  events: SessionEvent[]
  /** Those events are the end of the session's log (`src/log/log-window.ts`): where they start in it, and what is read of the lines before them. With none, they are the whole log. */
  before?: Pick<LogWindow, 'from' | 'turns' | 'earlier' | 'sent'> | undefined
  /** Read the batch of lines before the place `before` in the session's log: called as the reader nears the first row of the chat. */
  onOlder?: ((before: number) => void) | undefined
  /** That batch is being read. */
  loadingOlder?: boolean
  /** Whether the agent is still running; `null` while OpenAgent's list of sessions has not been read, so it is not known yet. */
  live: boolean | null
  /** What the session's card says, off the sessions poll: what the feed cannot carry (the details strip's facts, how the agent was set up, whether its record is being saved). Absent until the card is listed. */
  card?: (SessionDetailsCard & Pick<SessionMeta, 'status' | 'intent' | 'saving' | 'workspace' | 'resumeCommand' | 'branch' | 'base' | 'host' | 'otherHost' | 'publish' | 'earlierPrs' | 'copyPrs' | 'pr' | 'prState' | 'prTitle' | 'prDiff' | 'prChecks' | 'prConflictsWith' | 'options' | 'codingAccount'> & Partial<Pick<SessionMeta, 'endedAt' | 'updatedAt' | 'under' | 'backgroundSince'>>) | undefined
  /** What the launcher said about this session as it started it: shown until the session's record says it. */
  picks?: StartPicks | undefined
  /** The session's own name — the same label the rail shows (#1030). It leads the action bar as
   * the stable identity, so the branch renaming itself near the end of an agent (#736) reads as a
   * detail changing rather than the whole view changing. */
  label?: string | undefined
  /** The name is still being made, so the bar holds its place and shows it letter by letter. */
  naming?: boolean | undefined
  /** The session's project, said by the button under the message box. */
  projectName?: string | null | undefined
  files: string[]
  /** The live channel's health (#948) — surfaced as a banner under the top bar. */
  lost?: boolean
  /** The message the agent is writing, as far as it has got: shown after the feed while it runs. */
  writing?: string
  /** What the agent is thinking, as far as it has got: the live row says it while it thinks. */
  thinking?: string
  /** The live channel has brought the lines the session had written when it was opened; false while it replays them. */
  replayed?: boolean
  /** The prompt this page just started the agent with: shown until the agent's own prompt line arrives. */
  startedWith?: string | undefined
  /** A message continued this ended session (#959): it goes live again, on this page if it is still the one shown. */
  onContinued?: ((intent: string) => void) | undefined
  /** The page's Context, for the message box to send with the next message. */
  contextSet?: ContextSet | undefined
  /** Leave this session after it is deleted (#1032) — back to the project home. */
  onDeleted?: (() => void) | undefined
  /** A phone's back arrow in the top bar: to the page shown before. */
  onBack?: (() => void) | undefined
}) {
  // The log on screen: the live channel's while the agent works, its archive once it has ended.
  const channel = useMemo<LogWindow>(() => ({ from: before.from, turns: before.turns, earlier: before.earlier, sent: before.sent, events }), [before.from, before.turns, before.earlier, before.sent, events])
  const { archived, shown, window, feedLive } = useSessionFeed(projectId, sessionId, live, channel, replayed)
  // What is read off the whole session and not off its rows (what it spent, its errors, its session):
  // the lines shown, after what the page was sent of the lines before them.
  const linesRead = useMemo(() => (window.earlier.length > 0 ? [...window.earlier, ...shown] : shown), [window.earlier, shown])
  const older = useMemo(() => (onOlder && window.from > 0 ? () => onOlder(window.from) : undefined), [onOlder, window.from])
  // The batch before the place after a line is one that holds it, up to the lines the chat holds.
  const readBack = useMemo(() => (onOlder ? (place: number) => onOlder(place + 1) : undefined), [onOlder])
  // Where `#12` in an answer leads: the page the first module that links the project's references
  // gives it (`chat.references`), by the project's repository address. With none, `#12` stays text.
  const issueLinks = useIssueLinks(projectId)

  // Whether the agent is still working. A session that stops on a question ends `waiting` rather than
  // staying up, so a live session is a working one. One not known yet is neither working nor ended:
  // nothing is read for it and the bar waits.
  const working = live === true

  // What is set up for the agent before it begins, off its card: the chat's last row says its steps as they go.
  const { workspace, branch, driver, model } = card ?? {}
  // The computer the session runs on, where another one started it: it is only read here.
  const elsewhere = card?.otherHost && card.host ? card.host : undefined
  const setup = useMemo(() => ({ workspace, branch, driver, elsewhere: elsewhere !== undefined }), [workspace, branch, driver, elsewhere])
  // The coding agent the session is on: how its calls read in the chat. And how full this session's
  // context is: the session's own last reading, against what its agent says the model holds. Either
  // missing, no circle. The model itself is said by its agent's control.
  const ranOn = agentOf(useAgents(), driver)
  // The window its CLI said at the session's last turn, else what its agent says of the model; its
  // session's cap where that is less, which is where its agent compacts it.
  const modelWindow = card?.contextWindow ?? modelContextWindow(ranOn, model)
  const contextWindow = cappedWindow(modelWindow, card?.contextCap)
  const [open, setOpen] = useState(false)
  // What a row of the chat opens in a pane beside it: a changed file, a file a step names
  // ("Read index.html"), a live screen, a subagent.
  const { onOpenChange, onOpenFile, onOpenScreen, onOpenSubagent } = usePaneOpeners(projectId, sessionId)
  const toggle = useCallback(() => setOpen(o => !o), [])
  // What the file of an image a reply shows opens: a file of the session's checkout, in the pane of its files.
  const imageFiles = useMemo(() => (onOpenFile ? (path: string) => (inFilesPane(path, workspace) ? () => onOpenFile(path) : undefined) : undefined), [onOpenFile, workspace])

  // The messages on their way to the agent, from the box under the chat to the feed above it.
  // The prompt this page started the session with is on its way only until the session has ended.
  const { sending: shownSending, sendingAttachments, sentAt, onSending, waiting, queuedRows, queuedBusy, queuedRefused, onQueued, editInBox, giveBack } = useMessagesOnTheirWay(projectId, sessionId, shown, window.turns, live === false && archived !== null && !feedLive, card?.status === 'stopped', card?.endedAt, live === false ? undefined : startedWith, picks?.attachments)
  // A question answered from its card hands the focus on to the box, for what the person says next.
  const focusBox = useRef<(() => void) | null>(null)
  // A session writes its prompt line once its coding agent begins. Until then its prompt, off its card,
  // is the chat's first row, after a reload and on a session stopped before it began too. Not while a
  // working session's replay is still coming: its log is not read yet, and its prompt alone was the
  // chat of a session just starting ("Starting <its coding agent> 12m 36s"), for the moment the replay took.
  const replaying = working && !replayed
  const standIn = card?.intent ?? startedWith
  // Nor over lines that start after the log's first: the prompt is before them.
  const standsIn = standIn !== undefined && standIn !== '' && window.from === 0 && !replaying && !(live !== false && startedWith !== undefined) && !shown.some(isPrompt)
  const startedAt = card?.startedAt
  const chat = useMemo<SessionEvent[]>(
    () => (standsIn ? [{ kind: 'driver', event: { type: 'start', prompt: standIn }, ...(startedAt !== undefined ? { at: startedAt } : {}) }, ...shown] : shown),
    [standsIn, standIn, startedAt, shown],
  )
  // The agent works, or is about to: on a message just sent, or as its feed shows before the
  // agents poll does.
  const going = feedLive || shownSending !== undefined
  // Whether this agent kept its checkout (#737): a failed/stopped session does, a
  // clean one had it removed when it finished. Its menu opens that folder. Read again as the session
  // starts or ends, and once its clean-up is done; not before the page knows which it is, as only an
  // ended session's is shown (a read then was asked again the moment the sessions came in).
  const ownCheckout = useLoaded<string | null>(live === null ? null : () => projectSessions.folder(projectId, { sessionId }), null, [projectId, sessionId, live, card?.saving === true])
  const hasWorktree = live === false && ownCheckout !== null
  // How the agent ended (#948), read once for the Resume offer below:
  // its events say it, and until they are read (or when they hold no ending) its card does, so
  // both are right from the first frame.
  // A message or an answer on its way ended no turn: the session goes on with it. Nor did a question
  // answered whose record still says it waits, the session's log showing its next turn going on: the
  // record says so a poll later.
  const answered = card?.status === 'waiting' && isAgentActive(shown) && agentOutcome(shown) === undefined && shown.some(event => event.kind === 'end' && event.waiting === true)
  const outcome = working || shownSending !== undefined || answered ? undefined : (agentOutcome(shown) ?? (card ? cardOutcome(card.status) : undefined))
  // Whether this session's own facts are in, so the bar shows them together: its log (for an ended
  // session; a running one streams it). Before then the bar names the session and nothing else, never
  // facts left from the session before. A session seen before is ready at once, from what was read last
  // time. A read that has not answered within a second holds the bar back no longer: the facts
  // that are in show then.
  // Which run the second has passed for: a flag would still be the last session's for a frame.
  const [waitedFor, setWaitedFor] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setWaitedFor(sessionId), READY_WAIT_MS)
    return () => clearTimeout(timer)
  }, [sessionId])
  const ready = working || waitedFor === sessionId || archived !== null
  // Whether the feed shows this agent yet. On a first visit it would otherwise pass through what
  // each read still out has to say: "Waiting for the session to start…" while the list of sessions
  // is unread, the live channel's events, "Loading session…" while the archive is out, and only then
  // the archived log. It stays blank instead until the agent is known to run and its replay has
  // something to show, its archive has answered, or the second has passed, so it fills in one step.
  // Once it has shown this agent it keeps showing it: an agent that stops while watched keeps its
  // events on screen while the archive is read.
  const [settledFor, setSettledFor] = useState<string | null>(null)
  // Nor before the plugins are in, which draw its texts: on a page just loaded the feed came up
  // with its frame and no words (an empty message), then filled. Held back
  // the same second at most.
  const pluginsIn = useMountedModules().loaded || waitedFor === sessionId
  const feedSettled = pluginsIn && (settledFor === sessionId || (working && (!replaying || chat.length > 0 || shownSending !== undefined)) || archived !== null || waitedFor === sessionId)
  useEffect(() => {
    if (feedSettled) setSettledFor(sessionId)
  }, [feedSettled, sessionId])

  // The session's pull request, the one its record names, as the list of sessions marks it.
  const pr = useMemo(
    () => (card?.pr ? { ...card.pr, ...(card.prState ? { state: card.prState } : {}), ...(card.prTitle ? { title: card.prTitle } : {}), ...(card.prDiff ? { diff: card.prDiff } : {}), ...(card.prChecks ? { checks: card.prChecks } : {}), ...(card.prConflictsWith ? { conflictsWith: card.prConflictsWith } : {}) } : undefined),
    [card?.pr, card?.prState, card?.prTitle, card?.prDiff, card?.prChecks, card?.prConflictsWith],
  )
  // The session's state after its name. The list of sessions already says how an ended session ended, so the
  // bar says that from the first frame and never waits for this page's own reads. Once the reads
  // are in, the chat's own events say a question waits or how the last turn ended.
  // A question stays in the log until the session's next turn starts: its answer on the way, it is asked no more.
  const standing = ready
    ? shownStatus(live === null && !going ? null : going, feedLive && shownSending === undefined && pendingChoices(shown).length > 0, outcome)
    : live === false && card
      ? shownStatus(false, false, cardOutcome(card.status))
      : undefined
  // Working, its agent's turn over and idle on commands it left in the background: "In background" since then, not
  // working, nor waiting on the person. A message on its way wakes it.
  const idleSince = useMemo(() => (feedLive ? (backgroundSince(shown) ?? (backgroundWait(shown) !== undefined ? card?.backgroundSince : undefined)) : undefined), [feedLive, shown, card?.backgroundSince])
  const since = shownSending === undefined ? idleSince : undefined
  // What its work waits on the person for, as every list says it. A question is the chat's own to say, which knows of an answer first.
  const need = useWaiting().all.items.find(item => item.scope === 'session' && item.session === sessionId && item.projectId === projectId && needState(item) === 'unlanded')
  // The rest by the one rule for how a session stands, so the bar never says other than its row.
  const stands = standing !== undefined ? sessionState({ status: standing, saving: card?.saving, backgroundSince: since, prs: card && sessionPrs(card) }, need) : undefined
  // What the modules' parts of the page are told: whether the session works, as its feed shows it (a
  // message just sent included: a turn that ends is ended at once, before the list of sessions says
  // so), or has ended, and what the shell knows of it beside its work.
  const session = useMemo(
    () => {
      // The ones it opened before the one its record names now, each once and each a row of its own, oldest first.
      const earlierPrs = (card?.earlierPrs ?? []).filter(earlier => earlier.url !== pr?.url)
      return { projectId, sessionId, working: going, ended: live === false && !going, saving: card?.saving === true, ...(projectName ? { projectName } : {}), ...(pr ? { pr } : {}), ...(earlierPrs.length > 0 ? { earlierPrs } : {}), ...(card?.copyPrs?.length ? { copyPrs: card.copyPrs } : {}) }
    },
    [projectId, sessionId, live, going, card?.saving, projectName, pr, card?.earlierPrs, card?.copyPrs],
  )
  // The session's Activity panel: where it runs and with what, its context, what it does in the
  // background, and its changes, a row per repo with its next step.
  const listedProject = useProjects().find(one => one.id === projectId)
  const background = useMemo(() => (feedLive ? (backgroundWait(shown) ?? []) : []), [feedLive, shown])
  const finished = useMemo(() => (feedLive ? backgroundFinished(shown) : 0), [feedLive, shown])
  // The usage limit as it stands: the chat says it once, as it changes, and the panel keeps the figure.
  const usageLimit = useMemo(() => usageLimitNow(linesRead), [linesRead])
  const subagents = useMemo(
    () =>
      callSubagents(shown)
        .filter(one => one.status === 'working')
        .map(one => ({ key: `call:${one.id}`, name: one.name ?? one.role ?? 'Subagent', ...(one.startedAt !== undefined ? { since: one.startedAt } : {}), ...(one.task !== undefined ? { task: one.task } : {}) })),
    [shown],
  )
  const openChanges = useOpenChanges()
  // The session's options as the record keeps them, the launcher's until it is there; and what its next message goes with.
  const options: SessionOptions | undefined = card ? card.options : picks?.options
  const [next, setNext] = useNextOptions(projectId, sessionId)
  // A message box under the chat: until the session's record or its feed says whether it works there is none, nor for a session another computer started.
  const hasBox = !(live === null && !feedLive) && elsewhere === undefined
  // The meter's size is the Context the next message goes with (#2598), where the session takes one from here: the box's menu picks the same.
  const contextChoice = useMemo<ContextChoice | undefined>(() => {
    if (!hasBox) return undefined
    const pending = next?.['agent-driver']?.context
    return {
      // A record with none is of a session from before sessions were capped, which holds the full window.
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
      runsOn={elsewhere ?? 'This computer'}
      project={projectName ? { name: projectName, address: listedProject?.remote } : undefined}
      branch={branch}
      context={contextWindow !== undefined ? { used: card?.contextTokens ?? 0, size: contextWindow } : undefined}
      contextChoice={contextChoice}
      usageLimit={usageLimit}
      background={background}
      finished={finished}
      subagents={subagents}
      onOpenSubagent={onOpenSubagent}
      session={session}
    />
    </OpenChanges.Provider>
  )
  const { column } = useActivityPlace()
  // The step that waits, at the box: its label under the box, its card on it (NextStep).
  const step = useNextStep(session)

  return (
    <ChatPane
      {...(column ? { side: activity } : {})}
      top={
        <>
          <SessionActionBar
            projectId={projectId}
            sessionId={sessionId}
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
            {...(stands ? { stands } : {})}
            {...(stands?.state === 'background' ? { since } : {})}
            resumeCommand={card?.resumeCommand}
            activity={<ActivityButton>{activity}</ActivityButton>}
          />
          {/* The always-available session-details strip: agent + spend (#322). What the session changed is
              in the Changes pane, not here. */}
          {open && <SessionDetails events={linesRead} card={card} {...(pr ? { pr } : {})} />}
          <LimitNotice {...session} />
          {lost && <LostStreamNotice />}
        </>
      }
      bottom={
        <>
          {/* Why a step's press was refused, above the message box; the step itself is at the box (NextStep). */}
          {step.refused}
          {/* Until the session's record or its feed says whether it works, no box: it would say an ended session's words. */}
          {live === null && !feedLive ? null : elsewhere !== undefined ? (
            // A session another computer started is only read here: a
            // message would continue it on this computer, under its id, with this computer's
            // logins and none of its conversation.
            <div className="@container mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
              <p role="note" className="rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">
                {`This session is on ${elsewhere}. Continue it there.`}
              </p>
            </div>
          ) : (
          <SessionComposer
            projectId={projectId}
            sessionId={sessionId}
            // Working from the moment a message continues it, before its feed or the list of sessions says so: a ⌘Enter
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
      {/* Nothing to show yet is not the same thing in both states: a live session is waiting for its
          first event, a finished one is still reading its log. */}
      {!feedSettled ? null : live !== true && archived === null && shown.length === 0 ? (
        <ChatNote>Loading session…</ChatNote>
      ) : replaying && shown.length === 0 && shownSending === undefined ? (
        // A working session's log is replayed whole before it shows (`use-live-events.ts`): never its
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
        // Keyed by the session, as the rest of the page is not: what was opened in one agent's chat (its
        // turns, a run of its steps) is not open in the next one's, and each chat
        // opens at its own place, not where the one before was left.
        <SessionChat projectId={projectId} sessionId={sessionId} working={working} issueLinks={issueLinks} onOpenFile={onOpenFile} imageFiles={imageFiles} onOpenChange={onOpenChange} checkout={workspace} calls={ranOn?.calls}>
        <SessionFeed
          key={sessionId}
          events={chat}
          before={window}
          onOlder={older}
          onReadBack={readBack}
          loadingOlder={loadingOlder}
          projectId={projectId}
          sessionId={sessionId}
          // Not known until the session's card is listed.
          person={card === undefined ? null : card.options?.caller?.login}
          // A question's answer goes on with the session as a message does: on its way in the chat, and the shell is told.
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
          {...(feedLive ? {} : { openAt: 'end' as const, emptyLabel: "This session's log is empty." })}
          // A message just sent to an ended agent: the chat follows its end from the send on, not
          // only once the agent's own line arrives, by which time the chat had grown past the view.
          {...(going ? {} : { stick: false })}
          setup={setup}
          onOpenSubagent={onOpenSubagent}
          onOpenScreen={onOpenScreen}
        />
        </SessionChat>
      )}
    </ChatPane>
  )
}

/**
 * What the rows of a session's chat are given of the session: where `#12` leads (`issueLinks`), what opens a file a step or an
 * image names, or a change, its checkout, how its coding agent says its calls, and the reads of what its calls hold back.
 */
function SessionChat({ projectId, sessionId, working, issueLinks, onOpenFile, imageFiles, onOpenChange, checkout, calls, children }: {
  projectId: string
  sessionId: string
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
              <SessionCalls.Provider value={calls}>
                <CallSession.Provider value={useMemo(() => ({ projectId, sessionId, working }), [projectId, sessionId, working])}>
                  <CallDetailsOf projectId={projectId} sessionId={sessionId}>
                    {children}
                  </CallDetailsOf>
                </CallSession.Provider>
              </SessionCalls.Provider>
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
function withContext(options: SessionOptions, pick: ContextPick): SessionOptions {
  return { ...options, 'agent-driver': { ...options['agent-driver'], context: pick } }
}
