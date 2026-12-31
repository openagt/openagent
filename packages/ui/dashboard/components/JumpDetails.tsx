import type { ComponentType, ReactNode } from 'react'
import type { UiJumpResult, UiJumpState, UiWorkState } from '../module/places.js'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { formatAge } from '../lib/format-date.js'
import { needState } from '../lib/use-waiting.js'
import { cn } from '../lib/utils.js'
import { ProjectMark } from './ProjectMark.js'
import { KeyCaps } from './ShortcutList.js'
import { StateCell, StatePill } from './ui/state.js'

// The jump's details (#2781): beside its lists, what the highlighted row is, from what its row was
// built from, so moving the highlight reads nothing: what a module says of what it found (a session's
// state, branch, pull request and prompt), its project, and what it asks the person; a project's
// address, what works and waits there and its newest sessions; where a page, a repo or an entry of
// Settings takes the page.

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** What a row is, for its details. */
export type JumpAbout =
  /** What a module found (`jump.places`), or an entry of Settings: with a `state`, a piece of work, said by how it stands; else a place Enter opens, said by its icon. */
  | {
      kind: 'result'
      name: string
      icon?: Icon | undefined
      project?: { id: string; name: string } | undefined
      state?: UiJumpState | undefined
      date?: UiJumpResult['date'] | undefined
      facts?: UiJumpResult['facts'] | undefined
      text?: UiJumpResult['text'] | undefined
      /** What the session it opens asks the person. */
      asks?: string | undefined
    }
  | { kind: 'project'; project: ProjectSummary; name: string; hotkey?: string | undefined }
  | { kind: 'page'; name: string; icon: Icon }
  /** A repo: a project's, which opens it, or one Enter adds as a project, here at its folder or at its address. */
  | { kind: 'repo'; name: string; address?: string | undefined; folder?: string | undefined; project?: { id: string; name: string } | undefined; icon: Icon }

/** How many of a project's newest results of a module its details list. */
const NEWEST = 4

/** What waits on the person for the session a result opens. */
export const waitsOn = ({ projectId, opens }: UiJumpResult, waiting: readonly Waiting[]): Waiting | undefined =>
  'session' in opens ? waiting.find(item => item.projectId === projectId && item.run === opens.session) : undefined

/** The marks of work still going, or stopped on a question: what it has yet to commit, push or merge is not said over them. */
const GOING: ReadonlySet<UiWorkState> = new Set<UiWorkState>(['working', 'waiting', 'idle'])

/** How a result stands, given what waits on the person for it: in that item's words, by the rule every list of sessions follows (`runState`). */
export function jumpState(state: UiJumpState | undefined, waits: Waiting | undefined): UiJumpState | undefined {
  if (!waits) return state
  const mark = needState(waits)
  return mark === 'unlanded' && state && GOING.has(state.mark) ? state : { mark, word: waits.words }
}

export function JumpDetails({ about, recents, waiting, projectOf }: {
  about: JumpAbout
  /** What the modules that list recent results found, under each one's heading, to list a project's newest. */
  recents: readonly { label: string; results: readonly UiJumpResult[] }[]
  waiting: readonly Waiting[]
  /** A project's summary and its name as the person calls it. */
  projectOf: (id: string) => { project?: ProjectSummary | undefined; name: string }
}) {
  if (about.kind === 'result') {
    const { name, icon: Icon, project, state, date, facts = [], text, asks } = about
    return (
      <>
        {(state || date) && (
          <div className="flex items-center justify-between gap-3 text-xs text-faint-foreground">
            {state && <StatePill state={state.mark}>{state.word.charAt(0).toUpperCase() + state.word.slice(1)}</StatePill>}
            {date && (
              <span>
                {date.label} {formatAge(date.at)}
              </span>
            )}
          </div>
        )}
        {state ? <h3 className="text-base font-medium">{name}</h3> : <Heading lead={Icon && <Icon className="size-4 text-muted-foreground" aria-hidden />}>{name}</Heading>}
        <Facts>
          {project && (
            <Fact label="Project">
              <ProjectMark project={{ ...(projectOf(project.id).project ?? { id: project.id }), name: project.name }} small />
              <span className="truncate">{project.name}</span>
            </Fact>
          )}
          {facts.map(({ label, text, code }) => (
            <Fact key={label} label={label}>
              <span className={cn('truncate', code && 'font-mono')}>{text}</span>
            </Fact>
          ))}
        </Facts>
        {asks && <Said heading="Waiting on human" asks>{asks}</Said>}
        {text && <Said heading={text.heading}>{text.body}</Said>}
        {!state && <p className="text-xs text-muted-foreground">Press Enter to open it.</p>}
      </>
    )
  }
  if (about.kind === 'project') {
    const { project, name } = about
    const theirs = recents.map(({ label, results }) => ({ label, results: results.filter(result => result.projectId === project.id) }))
    const working = theirs.flatMap(({ results }) => results).filter(({ state }) => state?.mark === 'working').length
    const waits = waiting.filter(item => item.projectId === project.id).length
    return (
      <>
        <Heading lead={<ProjectMark project={{ ...project, name }} />} sub={project.remote}>
          {name}
        </Heading>
        {(working > 0 || waits > 0) && (
          <p className="text-xs text-muted-foreground">{[working > 0 && `${working} working`, waits > 0 && `${waits} waiting on human`].filter(Boolean).join(' · ')}</p>
        )}
        {theirs.map(({ label, results }) => (
          <Newest key={label} heading={`Newest ${label.toLowerCase()}`} results={results} waiting={waiting} />
        ))}
        {about.hotkey !== undefined && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            To open it, type <KeyCaps keys={[about.hotkey]} /> then Enter.
          </p>
        )}
      </>
    )
  }
  if (about.kind === 'page') {
    return (
      <>
        <Heading lead={<about.icon className="size-4 text-muted-foreground" aria-hidden />}>{about.name}</Heading>
        <p className="text-xs text-muted-foreground">Press Enter to open it.</p>
      </>
    )
  }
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
          <p className="text-xs text-muted-foreground">Press Enter to open the project.</p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{about.folder !== undefined ? 'Not a project yet. Press Enter to add it.' : 'Not on this computer. Press Enter to clone it and add it as a project.'}</p>
      )}
    </>
  )
}

/** The newest of what a module found in a project, by their dates, each with how it stands and its age. */
function Newest({ heading, results, waiting }: { heading: string; results: readonly UiJumpResult[]; waiting: readonly Waiting[] }) {
  const newest = results.flatMap(result => (result.date ? [{ ...result, at: result.date.at }] : [])).sort((a, b) => b.at.localeCompare(a.at)).slice(0, NEWEST)
  if (newest.length === 0) return null
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">{heading}</h4>
      {newest.map((result, index) => {
        const state = jumpState(result.state, waitsOn(result, waiting))
        return (
          <div key={index} className="flex h-7 items-center gap-2 text-sm">
            <span className="flex w-4 shrink-0 justify-center">{state && <StateCell state={state.mark} />}</span>
            <span className="min-w-0 flex-1 truncate">{result.name}</span>
            <span className="shrink-0 text-xs text-faint-foreground">{formatAge(result.at).replace(' ago', '')}</span>
          </div>
        )
      })}
    </section>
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
