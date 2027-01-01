import { useMemo } from 'react'
import { DiffStat, useModuleHost, usePolled } from '@openagt/ui/module'
import { HandoffOffers, WorkRow, type UiChatPartProps } from '@openagt/sessions/parts'
import type { Handoff } from '../src/handoff.js'
import { handoffSays, readHandoff, server, useHandoff } from './calls.js'
import { HandoffSummary } from './HandoffSummary.js'

// The session's copies of repos (its Context) in the panel of its work above the message box
// (`chat.part` at `work`): each has a row after the project's, read and taken further exactly as the
// project's is: its branch, what the branch holds, and its next steps (`chat.handoff` with the
// copy's name). A copy holding no work has no row. While the agent works, a copy's row says what it
// changed so far, as the project's row does, and offers no step yet. A copy may have several pull
// requests (a second checkout made in it, `branches create`, #2577): its row has the one of the
// branch it is on, and each other one has a row of its own after it, as the project's earlier ones do.
// A request of the session's in a repo the session has no copy of (opened with `github open` from a clone
// made outside the session, #2664) has a row too, after the copies': its repo, its number and its
// state, read off the session's record, with no count and no step, as there is no copy to read or act in.

/** How often, while the agent works, a session's copies are looked for (its agent may add one: `add`), and each one's work read. */
export const COPIES_WORKING_MS = 5_000

/** A row per copy that holds work, then one per request of the session's in a repo it has no copy of. */
export function CopyRows({ projectId, sessionId, working, ended, copyPrs }: UiChatPartProps) {
  const host = useModuleHost()
  // A copy is made as the session starts, and its agent may add one while it works: read while it works, and again when it stops or goes on.
  const names = usePolled<string[] | null>(() => server(host).copies(projectId, { sessionId }).catch(() => []), null, working ? COPIES_WORKING_MS : null, [projectId, sessionId, working], { remember: `git-branches:copies:${projectId}:${sessionId}` }).value
  // Only once the copies are read: a copy's request drawn alone first would jump into its copy's row.
  const uncopied = names === null ? [] : (copyPrs ?? []).filter(pr => !names.includes(pr.repo))
  return (
    <>
      {(names ?? []).map(repo => (
        <CopyRow key={repo} projectId={projectId} sessionId={sessionId} repo={repo} ended={ended} working={working} prs={(copyPrs ?? []).filter(pr => pr.repo === repo)} />
      ))}
      {uncopied.map(pr => (
        <WorkRow key={pr.url} name={pr.repo} branch={pr.branch} summary={pr.diff && <DiffStat added={pr.diff.additions} removed={pr.diff.deletions} className="text-xs font-medium" />} pr={pr} />
      ))}
    </>
  )
}

type CopyPr = NonNullable<UiChatPartProps['copyPrs']>[number]

/** The copy's row, then a row for each of its other requests. */
function CopyRow({ projectId, sessionId, repo, ended, working, prs }: { projectId: string; sessionId: string; repo: string; ended: boolean; working: boolean; prs: CopyPr[] }) {
  const host = useModuleHost()
  const { handoff: left } = useHandoff(host, { projectId, sessionId, repo }, { ended, working })
  // What the copy holds so far, read while the agent works; kept until the ended read is in, so the row never goes and comes back.
  const sofar = usePolled<Handoff | null>(working ? () => readHandoff(host, { projectId, sessionId, repo }) : null, null, COPIES_WORKING_MS, [projectId, sessionId, repo, working]).value
  const handoff = ended ? (left ?? sofar) : working ? sofar : null
  const shown = handoff !== null && handoffSays(handoff)
  // The copy's row has the request of the branch it is on, else the newest of the ones whose branch is not known; a copy with no row of its work has a row for each.
  const pr = shown ? (prs.find(one => one.branch !== undefined && one.branch === handoff.branch) ?? [...prs].reverse().find(one => one.branch === undefined)) : undefined
  const others = prs.filter(one => one !== pr)
  // The next step is asked again as what the copy holds or its request moves, as the project's row asks it: a request just merged offers no merge.
  const again = useMemo(() => ({}), [handoff, pr?.url, pr?.state, pr?.conflictsWith])
  const settled = ended && left !== null
  return (
    <>
      {shown && (
        <WorkRow
          name={repo}
          branch={handoff.branch}
          summary={settled ? <HandoffSummary handoff={handoff} /> : <ChangedSoFar handoff={handoff} />}
          pr={pr}
          actions={settled ? <HandoffOffers projectId={projectId} sessionId={sessionId} repo={repo} again={again} /> : undefined}
          setAside={settled && handoff.setAside === true}
        />
      )}
      {others.map(other => (
        <CopyPrRow key={other.url} projectId={projectId} sessionId={sessionId} repo={repo} ended={ended} pr={other} />
      ))}
    </>
  )
}

/** One of a copy's requests other than its branch's: the copy's name, the request's branch, its mark, and while it is open its own step (`chat.handoff` with the copy and its number). */
function CopyPrRow({ projectId, sessionId, repo, ended, pr }: { projectId: string; sessionId: string; repo: string; ended: boolean; pr: CopyPr }) {
  // Asked again as the request moves: one just merged offers no merge.
  const again = useMemo(() => ({}), [pr.state, pr.conflictsWith])
  const open = pr.state === 'open' || pr.state === 'draft'
  return (
    <WorkRow
      name={repo}
      branch={pr.branch}
      summary={pr.diff && <DiffStat added={pr.diff.additions} removed={pr.diff.deletions} className="text-xs font-medium" />}
      pr={pr}
      actions={ended && open ? <HandoffOffers projectId={projectId} sessionId={sessionId} repo={repo} pr={pr.number} again={again} /> : undefined}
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
