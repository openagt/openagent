import { useMemo } from 'react'
import { HandoffOffers, useModuleHost, usePolled, WorkRow, type UiWorkProps } from '@openagt/ui/module'
import { handoffSays, readHandoff, server, useHandoff, type Handoff } from './calls.js'
import { HandoffSummary } from './HandoffSummary.js'

// The session's copies of repos (its Context) in the panel of its work above the message box
// (`chat.work`): each has a row after the project's, read and taken further exactly as the
// project's is: its branch, what the branch holds, and its next steps (`chat.handoff` with the
// copy's name). A copy holding no work has no row. While the agent works, a copy's row says what it
// changed so far, as the project's row does, and offers no step yet.

/** How often, while the agent works, a session's copies are looked for (its agent may add one: `add`), and each one's work read. */
export const COPIES_WORKING_MS = 5_000

/** A row per copy that holds work. */
export function CopyRows({ projectId, agentId, working, ended, copyPrs }: UiWorkProps) {
  const host = useModuleHost()
  // A copy is made as the run starts, and its agent may add one while it works: read while it works, and again when it stops or goes on.
  const names = usePolled<string[] | null>(() => server(host).copies(projectId, { agentId }).catch(() => []), [], working ? COPIES_WORKING_MS : null, [projectId, agentId, working], { remember: `git-branches:copies:${projectId}:${agentId}` }).value
  return (
    <>
      {(names ?? []).map(repo => (
        <CopyRow key={repo} projectId={projectId} agentId={agentId} repo={repo} ended={ended} working={working} pr={copyPrs?.find(pr => pr.repo === repo)} />
      ))}
    </>
  )
}

function CopyRow({ projectId, agentId, repo, ended, working, pr }: { projectId: string; agentId: string; repo: string; ended: boolean; working: boolean; pr: UiWorkProps['pr'] }) {
  const host = useModuleHost()
  const { handoff: left } = useHandoff(host, { projectId, agentId, repo }, { ended, working })
  // What the copy holds so far, read while the agent works; kept until the ended read is in, so the row never goes and comes back.
  const sofar = usePolled<Handoff | null>(working ? () => readHandoff(host, { projectId, agentId, repo }) : null, null, COPIES_WORKING_MS, [projectId, agentId, repo, working]).value
  const handoff = ended ? (left ?? sofar) : working ? sofar : null
  // The next step is asked again as what the copy holds or its request moves, as the project's row asks it: a request just merged offers no merge.
  const again = useMemo(() => ({}), [handoff, pr?.url, pr?.state])
  if (!handoff || !handoffSays(handoff)) return null
  const settled = ended && left !== null
  return (
    <WorkRow
      name={repo}
      branch={handoff.branch}
      summary={settled ? <HandoffSummary handoff={handoff} /> : <ChangedSoFar handoff={handoff} />}
      pr={pr}
      actions={settled ? <HandoffOffers projectId={projectId} agentId={agentId} repo={repo} again={again} /> : undefined}
      setAside={settled && handoff.setAside === true}
    />
  )
}

/** While the agent works: how many files of the copy it has changed so far, committed or not. */
function ChangedSoFar({ handoff }: { handoff: Handoff }) {
  const files = new Set([...handoff.files.map(file => file.path), ...(handoff.pendingFiles ?? [])]).size
  if (files === 0) return null
  return (
    <span className="text-muted-foreground">
      {files} {files === 1 ? 'file' : 'files'}
    </span>
  )
}
