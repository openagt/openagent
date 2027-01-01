import { useMemo, useRef } from 'react'
import { DiffStat, useModuleHost } from '@openagt/ui/module'
import { ChatParts, HandoffOffers, WorkRow, type UiChatPartProps } from '@openagt/sessions/parts'
import type { Handoff } from '../src/handoff.js'
import { handoffSays, useHandoff, useWorktree } from './calls.js'
import { Committing } from './Committing.js'
import { HandoffSummary } from './HandoffSummary.js'

// The project's row in the panel of a session's work above its message box (`chat.part` at `work`, before
// the copies' rows): the session's branch, what it holds, its pull request and the next step. The
// requests the session opened before that one each have a row of their own, before it (github's):
// all the work not in a request yet (files left uncommitted, commits not pushed) is this row's.
//
// While the session works the row is read off its checkout (its branch, clean or dirty), and says
// what the modules' summaries say (`chat.part` at `summary`: the Changes pane's count) and "Committing…"
// while the agent does what the Commit press asked. Once the session has ended its branch is read
// (#799, #1023): what the branch holds, and its next steps (`chat.handoff`). The branch read is
// branch-addressed, so it survives the checkout: a clean session's checkout is removed when it ends.
// A session that worked in the project's own folder has no branch: its row says what is uncommitted
// there, offers Commit, and goes once nothing is.

/**
 * The project's row, while there is something to say: a pull request, in whatever state (a merged
 * or closed one too, its mark saying so, as Claude Code keeps its row), uncommitted changes while
 * the agent works, or, once it has ended and its branch is read, what the branch holds. A session that
 * changed nothing has no row, nor one whose work landed with no request, or whose branch merged.
 */
export function ProjectRow(session: UiChatPartProps) {
  const { projectId, sessionId, working, ended, saving, projectName, pr, earlierPrs = [] } = session
  const host = useModuleHost()
  // The session's checkout, read while it works and again the moment a turn starts or ends.
  const checkout = useWorktree(host, projectId, sessionId, working)
  // What the branch holds (#1023), read once the session has ended, and while it works for what it
  // pushed: that is its work already, though nothing is handed off yet. While the session's clean-up is going, its checkout is
  // being removed, and an empty branch is deleted with it, so a publish offered then turned into
  // "Branch gone" moments later: the answer is only shown then for a branch with commits of its
  // own, which the clean-up keeps.
  const read = useHandoff(host, { projectId, sessionId }, { ended, saving, working, whileWorking: true })
  const kept = read.handoff !== null && read.handoff.exists && !read.handoff.empty
  const { handoff, state } = saving && !kept ? { handoff: null, state: 'unknown' as const } : read
  const known = state !== 'unknown'
  // Over: there is no step left and no request to name. A session's request keeps its row, as a copy's does.
  const over = ended && pr === undefined && (handoff?.landed === true || (handoff?.inFolder === true && !handoffSays(handoff)) || (handoff?.merged === true && !handoff?.pendingFiles?.length))
  // Once the row has something to say for this session it keeps it (`held`): a session makes its own last
  // commit while it cleans up, after its turn ends, and the branch read taken in between answers
  // for a branch that holds nothing, which used to hide the row for the seconds until the next
  // read. A row that is there stays while the agent works (it committed: its checkout is clean
  // again) and while an ended agent's branch is still being read, so it never goes and comes back.
  const last = useRef<{ sessionId: string | null; shows: boolean; branch?: string | undefined }>({ sessionId: null, shows: false })
  const same = last.current.sessionId === sessionId
  const held = same && last.current.shows
  // An ended session's row comes up once its branch is read, all of it at once: shown on the pull
  // request alone, it came up with the request's number and grew the work and the next step a
  // moment later. So does a session not known yet to be going or ended.
  // While it works, commits it pushed are its work already: the row says them, before any pull request.
  const pushed = working && handoff?.pushed === true && !handoff.empty ? handoff : null
  const shows = !over && (ended ? (known ? pr !== undefined || handoffSays(handoff) || held : held) : working ? pr !== undefined || checkout?.checkout?.dirty === true || pushed !== null || held : held)
  // The branch is the checkout's, and with none the branch read's; with neither, the one the row
  // last said: the checkout's read answers without one for the moment its folder is being removed.
  const branch = checkout?.branch ?? handoff?.branch ?? (same ? last.current.branch : undefined)
  last.current = { sessionId, shows, branch }
  // The request's own count, where the branch's is not it: beside the requests opened before it, the
  // branch's count would be theirs too, and a branch the session changed nothing on says nothing of a
  // request whose commits are elsewhere (on GitHub, or on another branch).
  const unchanged = ended && known && !handoffSays(handoff)
  const ofRequest = pr !== undefined && (unchanged || (earlierPrs.length > 0 && pr.diff !== undefined))
  // The next step is asked again as what the branch holds or the session's request moves, or conflicts: one that conflicts offers its merge greyed.
  const again = useMemo(() => ({}), [handoff, pr?.url, pr?.state, pr?.conflictsWith, saving])
  // Not read yet, or refused: nothing is known, which the panel does not say as "No changes yet."
  if (!shows || branch === undefined) return !working && !known ? <span hidden data-work-unread /> : null
  return (
    <WorkRow
      project
      name={projectName || 'This project'}
      branch={branch}
      path={checkout?.checkout?.path}
      summary={
        ofRequest ? (
          pr.diff && <DiffStat added={pr.diff.additions} removed={pr.diff.deletions} className="text-xs font-medium" />
        ) : ended && known ? (
          <HandoffSummary handoff={handoff} />
        ) : (
          <WorkingSummary session={session} pushed={pushed} />
        )
      }
      pr={pr}
      actions={ended ? <HandoffOffers projectId={projectId} sessionId={sessionId} again={again} /> : undefined}
      setAside={ended && handoff?.setAside === true}
    />
  )
}

/**
 * What the row says until the ended session's branch is read: what it pushed so far, "Committing…",
 * and the modules' summaries. A just-stopped session keeps showing them until its branch is read, so
 * the summary swaps once, to what the branch holds, instead of blanking for the beat the read takes (#1030).
 */
function WorkingSummary({ session, pushed }: { session: UiChatPartProps; pushed: Handoff | null }) {
  return (
    <>
      {pushed && <HandoffSummary handoff={pushed} />}
      <Committing projectId={session.projectId} sessionId={session.sessionId} working={session.working} />
      <ChatParts at="summary" session={session} />
    </>
  )
}
