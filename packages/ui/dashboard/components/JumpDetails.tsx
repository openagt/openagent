import type { ComponentType, ReactNode } from 'react'
import type { FoundAgent, ProjectSummary, Waiting } from '../../src/index.js'
import { agentLabel } from '../lib/agent-label.js'
import { formatAge } from '../lib/format-date.js'
import { runPrs } from '../lib/pr-marks.js'
import { runCell, runState } from '../lib/run-words.js'
import { cn } from '../lib/utils.js'
import { ProjectMark } from './ProjectMark.js'
import { RunMark } from './RunMark.js'
import { KeyCaps } from './ShortcutList.js'
import { StatePill } from './ui/state.js'

// The jump's details (#2781): beside its lists, what the highlighted row is, from what its row was
// built from, so moving the highlight reads nothing: a session's state, its project, branch and pull
// request, what it asks and what it was asked; a project's address, what runs and waits there and its
// newest sessions; where a page, a repo, a module's place or an entry of Settings takes the page.

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** What a row is, for its details. */
export type JumpAbout =
  | { kind: 'session'; run: FoundAgent; waits?: Waiting | undefined }
  | { kind: 'project'; project: ProjectSummary; name: string; hotkey?: string | undefined }
  | { kind: 'page'; name: string; icon: Icon }
  /** A repo: a project's, which opens it, or one Enter adds as a project, here at its folder or at its address. */
  | { kind: 'repo'; name: string; address?: string | undefined; folder?: string | undefined; project?: { id: string; name: string } | undefined; icon: Icon }
  /** A place within a page: what a module finds (`jump.places`, a project's ticket), an entry of Settings, a project's or the person's. */
  | { kind: 'place'; name: string; within: string; project?: { id: string; name: string } | undefined; icon: Icon }

/** How many of a project's sessions its details list. */
const NEWEST = 4

export function JumpDetails({ about, runs, waiting, projectOf }: {
  about: JumpAbout
  /** Every run the jump has read, to list a project's newest. */
  runs: readonly FoundAgent[]
  waiting: readonly Waiting[]
  /** A project's summary and its name as the person calls it. */
  projectOf: (id: string) => { project?: ProjectSummary | undefined; name: string }
}) {
  if (about.kind === 'session') {
    const { run, waits } = about
    const { state, word } = runState({ ...run.agent, prs: runPrs(run.agent) }, waits)
    const { project, name } = projectOf(run.projectId)
    return (
      <>
        <div className="flex items-center justify-between gap-3 text-xs text-faint-foreground">
          <StatePill state={runCell(state)}>{word.charAt(0).toUpperCase() + word.slice(1)}</StatePill>
          {run.agent.startedAt && <span>Started {formatAge(run.agent.startedAt)}</span>}
        </div>
        <h3 className="text-base font-medium">{agentLabel(run.agent)}</h3>
        <Facts>
          <Fact label="Project">
            <ProjectMark project={{ ...(project ?? { id: run.projectId }), name }} small />
            <span className="truncate">{name}</span>
          </Fact>
          {run.agent.branch && (
            <Fact label="Branch">
              <span className="truncate font-mono">{run.agent.branch}</span>
            </Fact>
          )}
          {run.agent.pr && (
            <Fact label="Pull request">
              <span className="truncate">{[`#${run.agent.pr.number}`, run.agent.prTitle].filter(Boolean).join(' · ')}</span>
            </Fact>
          )}
        </Facts>
        {waits?.detail && <Said heading="Asks you" asks>{waits.detail}</Said>}
        {run.agent.intent && <Said heading="Asked">{run.agent.intent}</Said>}
      </>
    )
  }
  if (about.kind === 'project') {
    const { project, name } = about
    const theirs = runs.filter(run => run.projectId === project.id)
    // One idle on commands in the background is not at work.
    const working = theirs.filter(run => runState(run.agent).state === 'running').length
    const waits = waiting.filter(item => item.projectId === project.id).length
    const newest = [...theirs].sort((a, b) => b.agent.startedAt.localeCompare(a.agent.startedAt)).slice(0, NEWEST)
    return (
      <>
        <Heading lead={<ProjectMark project={{ ...project, name }} />} sub={project.remote}>
          {name}
        </Heading>
        {(working > 0 || waits > 0) && (
          <p className="text-xs text-muted-foreground">{[working > 0 && `${working} working`, waits > 0 && `${waits} waiting on human`].filter(Boolean).join(' · ')}</p>
        )}
        {newest.length > 0 && (
          <section>
            <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Newest sessions</h4>
            {newest.map(run => (
              <div key={run.agent.id} className="flex h-7 items-center gap-2 text-sm">
                <span className="flex w-4 shrink-0 justify-center">
                  <RunMark status={runState({ ...run.agent, prs: runPrs(run.agent) }, waiting.find(item => item.projectId === run.projectId && item.run === run.agent.id)).state} />
                </span>
                <span className="min-w-0 flex-1 truncate">{agentLabel(run.agent)}</span>
                <span className="shrink-0 text-xs text-faint-foreground">{formatAge(run.agent.startedAt).replace(' ago', '')}</span>
              </div>
            ))}
          </section>
        )}
        {about.hotkey !== undefined && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Type <KeyCaps keys={[about.hotkey]} /> and Enter to open it from anywhere.
          </p>
        )}
      </>
    )
  }
  if (about.kind === 'page') {
    return (
      <>
        <Heading lead={<about.icon className="size-4 text-muted-foreground" aria-hidden />}>{about.name}</Heading>
        <p className="text-xs text-muted-foreground">Enter opens it.</p>
      </>
    )
  }
  if (about.kind === 'repo') {
    const { project } = about
    return (
      <>
        <Heading lead={<about.icon className="size-4 text-muted-foreground" aria-hidden />} sub={about.address ?? about.folder}>
          {about.name}
        </Heading>
        {project ? (
          <>
            <Facts>
              <Fact label="Project">
                <ProjectMark project={{ ...(projectOf(project.id).project ?? { id: project.id }), name: project.name }} small />
                <span className="truncate">{project.name}</span>
              </Fact>
            </Facts>
            <p className="text-xs text-muted-foreground">Enter opens the project.</p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{about.folder !== undefined ? 'Not a project yet: Enter adds it as one.' : 'Not on this computer: Enter adds it as a project, cloning it here first.'}</p>
        )}
      </>
    )
  }
  const { project } = about
  return (
    <>
      <Heading lead={<about.icon className="size-4 text-muted-foreground" aria-hidden />}>{about.name}</Heading>
      <Facts>
        {project && (
          <Fact label="Project">
            <ProjectMark project={{ ...(projectOf(project.id).project ?? { id: project.id }), name: project.name }} small />
            <span className="truncate">{project.name}</span>
          </Fact>
        )}
        <Fact label="In">{about.within}</Fact>
      </Facts>
      <p className="text-xs text-muted-foreground">Enter opens it.</p>
    </>
  )
}

/** A place's name, its mark before it and its address under it. */
function Heading({ lead, sub, children }: { lead: ReactNode; sub?: string | undefined; children: ReactNode }) {
  return (
    <div>
      <h3 className="flex items-center gap-2 text-base font-medium">
        <span className="flex shrink-0">{lead}</span>
        <span className="min-w-0 truncate">{children}</span>
      </h3>
      {sub && <p className="mt-1 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">{children}</dl>
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-faint-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5">{children}</dd>
    </>
  )
}

/** Words a person or a run said, under a heading, a rule before them: what a run asks in what it waits on's colour. */
function Said({ heading, asks = false, children }: { heading: string; asks?: boolean; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">{heading}</h4>
      <p className={cn('line-clamp-6 border-l-2 pl-3 text-sm', asks ? 'border-warning' : 'border-hairline')}>{children}</p>
    </section>
  )
}
