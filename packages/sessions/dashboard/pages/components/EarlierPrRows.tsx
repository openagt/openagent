import { useMemo } from 'react'
import { DiffStat } from '@openagt/ui/module'
import { ChatParts, HandoffOffers, WorkRow, type UiChatPartProps } from '@openagt/sessions/parts'

// The pull requests of the project a session opened before its last, in its Changes and on the card of
// its next step (before the modules' rows, `chat.part` at `work`): one
// row each, the oldest first, as the project's row says its own request. Each has its repository's
// name, its number, its state's mark and colour, its own `+N −N` as its git host counts its diff, and,
// while it is open, its own next step (`chat.handoff` with its number): the presses a session's one
// request gets, its merge first. A merged or closed one has no step. The work not in any request yet
// (files left uncommitted, commits not pushed) is the project's row's, the last request's.

type EarlierPr = NonNullable<UiChatPartProps['earlierPrs']>[number]

/** The rows of a session's work: its earlier pull requests', then the modules' (`chat.part` at `work`). */
export function WorkRows({ session }: { session: UiChatPartProps }) {
  return (
    <>
      <EarlierPrRows {...session} />
      <ChatParts at="work" session={session} />
    </>
  )
}

/** A row per pull request the session opened before its last, the oldest first. */
export function EarlierPrRows({ projectId, sessionId, ended, projectName, earlierPrs = [] }: UiChatPartProps) {
  return (
    <>
      {earlierPrs.map(pr => (
        <EarlierPrRow key={pr.url} projectId={projectId} sessionId={sessionId} ended={ended} name={projectName || 'This project'} pr={pr} />
      ))}
    </>
  )
}

function EarlierPrRow({ projectId, sessionId, ended, name, pr }: { projectId: string; sessionId: string; ended: boolean; name: string; pr: EarlierPr }) {
  // Asked again as the request moves: one just merged offers no merge; one that conflicts, its merge greyed.
  const again = useMemo(() => ({}), [pr.state, pr.conflictsWith])
  const open = pr.state === 'open' || pr.state === 'draft'
  return (
    <WorkRow
      project
      name={name}
      branch={pr.branch}
      summary={pr.diff && <DiffStat added={pr.diff.additions} removed={pr.diff.deletions} className="text-xs font-medium" />}
      pr={pr}
      actions={ended && open ? <HandoffOffers projectId={projectId} sessionId={sessionId} pr={pr.number} again={again} /> : undefined}
    />
  )
}
