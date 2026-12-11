import { useMemo } from 'react'
import { DiffStat, HandoffOffers, WorkRow, type UiWorkProps } from '@openagt/ui/module'

// The pull requests of the project a session opened before its last, in the panel of its work above
// the message box and the line over it (`chat.work`, before git-branches' row of the project): one
// row each, the oldest first, as the project's row says its own request. Each has its repository's
// name, its number, its state's mark and colour, its own `+N −N` as GitHub counts its diff, and,
// while it is open, its own next step (`chat.handoff` with its number): the presses a session's one
// request gets, its merge first. A merged or closed one has no step. The work not in any request yet
// (files left uncommitted, commits not pushed) is the project's row's, the last request's.

type EarlierPr = NonNullable<UiWorkProps['earlierPrs']>[number]

/** A row per pull request the session opened before its last, the oldest first. */
export function EarlierPrRows({ projectId, agentId, ended, projectName, earlierPrs = [] }: UiWorkProps) {
  return (
    <>
      {earlierPrs.map(pr => (
        <EarlierPrRow key={pr.url} projectId={projectId} agentId={agentId} ended={ended} name={projectName || 'This project'} pr={pr} />
      ))}
    </>
  )
}

function EarlierPrRow({ projectId, agentId, ended, name, pr }: { projectId: string; agentId: string; ended: boolean; name: string; pr: EarlierPr }) {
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
      actions={ended && open ? <HandoffOffers projectId={projectId} agentId={agentId} pr={pr.number} again={again} /> : undefined}
    />
  )
}
