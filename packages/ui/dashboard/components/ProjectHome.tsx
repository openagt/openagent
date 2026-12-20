import { useState, type ReactNode } from 'react'
import { cn } from '../lib/utils.js'
import type { ProjectError, ProjectSummary } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { StartAgentForm } from './StartAgentForm.js'
import { NewSessionBar } from './NewSessionBar.js'
import { BoxNotes, ComposerShape } from './Composer.js'
import { TopBar } from './Panes.js'
import { ProjectErrorLines } from './ProjectErrorLines.js'
import { ProjectItemsLine } from './Attention.js'
import type { StartPicks } from '../lib/started-from.js'
import { useIsMobile } from '../lib/use-mobile.js'

// The project home / launcher: the "New agent session" page. It is never consumed by an agent: starting
// one appends an agent to the rail and adds that agent's own view (AgentView) alongside, and this
// page stays put, so you can launch again.
//
// The box to start an agent is what the page is for, and the page holds nothing else (his pick): the
// page's question, the box under it, and under the box what the project needs fixed, a quiet line
// each. From 768px up the three stand as one group in the page's middle, a little above its centre,
// and what would stop a run stands between the question and the box, lifting the question, never over
// it (a new user's "Connect GitHub" hid "What should we build…"); on a phone the box is at the
// bottom, in the thumb's reach, and the question in the middle of the room over it. What waits on
// the person is not here: it is the sidebar's "Waiting on human" and the Overview. Starting a run
// carries the box to its place on the run's page (StartAgentForm). The project's Docs are not here:
// they are the Docs pane (Panes), on this page as on an agent's.
export function ProjectHome({
  projectId,
  projectName,
  onAgentStarted,
  files,
  context,
  addContext,
  removeContext,
  toggleContext,
  errors,
  projects,
  onPickProject,
}: {
  projectId: string
  /** Every project, for the picker of where the session works. */
  projects: readonly ProjectSummary[]
  /** Open the "New agent session" page of another project, or of no project. */
  onPickProject: (projectId: string) => void
  /** The project's name, for the launcher's chip; absent until the projects are read. */
  projectName?: string | null | undefined
  /** Carries the started agent's id through to the shell; dropping it is what #1169 was. */
  onAgentStarted?: ((intent: string, agentId: string, runsOn?: string, picks?: StartPicks) => void) | undefined
  files: string[]
  /** The Context set and its edits, owned by the shell and shared with the file tree (#492). */
  context: Set<string>
  addContext: (path: string) => void
  removeContext: (path: string) => void
  toggleContext: (path: string) => void
  /** What the daemon currently finds wrong with the project (#1500), off the shell's project list. */
  errors?: ProjectError[] | undefined
}) {
  const noProject = projectId === SESSIONS_ID
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NewSessionBar />
      <Middle question={noProject ? 'What should we work on?' : `What should we build in ${projectName ?? projectId}?`}>
        <StartAgentForm
          projectId={projectId}
          projectName={projectName}
          onAgentStarted={onAgentStarted}
          files={files}
          context={context}
          addContext={addContext}
          removeContext={removeContext}
          toggleContext={toggleContext}
          onPickProject={onPickProject}
        />
        {/* What the project needs, 12 under the box's row (the form keeps 16 under itself), on the box's edges; with nothing to say, no room is kept. */}
        <div data-testid="home-notices" className="mx-auto -mt-1 flex w-full max-w-3xl flex-col gap-2 px-4 pb-4 empty:hidden">
          {/* What holds back the agents started on the project first, then what a press fixes. */}
          <ProjectErrorLines errors={errors} />
          <ProjectItemsLine projectId={projectId} />
        </div>
      </Middle>
    </div>
  )
}

/**
 * The page under its top bar: the question, and under it the box with what stands under the box.
 * From 768px up they are one group in the middle, a little above the centre (more room is kept
 * under the group than over it), and a group taller than the page scrolls from its top. There the
 * box's notes (what would stop a run, why a Start was refused) are laid between the question and the
 * box: the question and the notes are one stack standing on the box, so a note lifts the question
 * into the room over the group, and neither hides the other, nor does the box move. On a phone the
 * box is at the bottom and the question in the middle of the room over it, the notes over the page
 * right above the box.
 */
function Middle({ question, children }: { question?: string; children: ReactNode }) {
  const isMobile = useIsMobile()
  const [notes, setNotes] = useState<HTMLElement | null>(null)
  const heading = question !== undefined && <h2 className={cn('text-center font-medium text-balance break-words', isMobile ? 'text-xl' : 'mb-6 text-2xl tracking-[-0.015em]')}>{question}</h2>
  return (
    <div className="scrollbar-thin scrollbar-gutter-stable flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div data-testid="home-middle" className={cn('flex shrink-0 flex-col', isMobile ? 'flex-1' : 'my-auto pt-6 pb-[14vh]')}>
        {/* The question's room, a line of it, is kept while it is not known yet, so the box does not step down under it. 24 over the box, 8 of them the form's own. */}
        <div className={cn('relative mx-auto flex w-full max-w-3xl flex-col justify-center px-4', isMobile ? 'min-h-7 flex-1 py-4' : 'mb-4 min-h-8')}>
          {/* The scale's largest steps: a page's title from 768px up, a title on a phone. */}
          {isMobile ? (
            heading
          ) : (
            // Standing on the box: the room's 16 and the form's 8 down to it. The question 24 over the box, or over the first note, the notes 12 over the box (their own).
            <div data-testid="home-question" className="absolute inset-x-4 -bottom-6 flex flex-col">
              {heading}
              <div ref={setNotes} />
            </div>
          )}
        </div>
        <div className="shrink-0">
          <BoxNotes.Provider value={isMobile ? null : notes}>{children}</BoxNotes.Provider>
        </div>
      </div>
    </div>
  )
}

/**
 * The launcher while the projects are read, so the address cannot yet say which project it is: its
 * top bar's row and its box's shape where the box will stand.
 */
export function ProjectHomeShape() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar>
        <div className="h-11" />
      </TopBar>
      <Middle>
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
          <ComposerShape />
        </div>
      </Middle>
    </div>
  )
}
