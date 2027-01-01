import type { ProjectSummary } from '@openagt/ui/module'
import { LauncherFrame, ProjectErrorLines, ProjectItemsLine, SESSIONS_ID, type ProjectError, type StartPicks } from '@openagt/ui/module/sessions'
import { StartSessionForm } from './StartSessionForm.js'
import { NewSessionBar } from './NewSessionBar.js'

// The project home / launcher: the "New agent session" page. It is never consumed by an agent: starting
// one appends an agent to the rail and adds that agent's own view (SessionView) alongside, and this
// page stays put, so you can launch again.
//
// The box to start an agent is what the page is for, and the page holds nothing else (his pick): the
// page's question, the box under it, and under the box what the project needs fixed, a quiet line
// each. From 768px up the three stand as one group in the page's middle, a little above its centre,
// and what would stop a session stands between the question and the box, lifting the question, never over
// it (a new user's "Connect GitHub" hid "What should we build…"); on a phone the box is at the
// bottom, in the thumb's reach, and the question in the middle of the room over it. What waits on
// the person is not here: it is the Overview's "Waiting on human". Starting a session
// carries the box to its place on the session's page (StartSessionForm). The project's Docs are not here:
// they are the Docs pane (Panes), on this page as on an agent's.
export function ProjectHome({
  projectId,
  projectName,
  onSessionStarted,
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
  /** Carries the started session's id through to the shell; dropping it is what #1169 was. */
  onSessionStarted?: ((intent: string, sessionId: string, picks?: StartPicks) => void) | undefined
  files: string[]
  /** The Context set and its edits, owned by the page (SessionPages) and shared with the file tree (#492). */
  context: Set<string>
  addContext: (path: string) => void
  removeContext: (path: string) => void
  toggleContext: (path: string) => void
  /** What OpenAgent currently finds wrong with the project (#1500), off the shell's project list. */
  errors?: ProjectError[] | undefined
}) {
  const noProject = projectId === SESSIONS_ID
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NewSessionBar />
      <LauncherFrame question={noProject ? 'What should we work on?' : `What should we build in ${projectName ?? projectId}?`}>
        <StartSessionForm
          projectId={projectId}
          projectName={projectName}
          onSessionStarted={onSessionStarted}
          files={files}
          context={context}
          addContext={addContext}
          removeContext={removeContext}
          toggleContext={toggleContext}
          onPickProject={onPickProject}
        />
        {/* What the project needs, 12 under the box's row (the form keeps 16 under itself), on the box's edges, also while its menu is open and the box is wider; with nothing to say, no room is kept. */}
        <div data-testid="home-notices" className="mx-auto -mt-1 flex w-full max-w-3xl flex-col gap-2 px-4 pb-4 transition-[max-width] duration-180 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none peer-has-[[data-session-setup][data-popup-open]]/form:max-w-[57rem] empty:hidden">
          {/* What holds back the agents started on the project first, then what a press fixes. */}
          <ProjectErrorLines errors={errors} />
          <ProjectItemsLine projectId={projectId} />
        </div>
      </LauncherFrame>
    </div>
  )
}
