import { useContextFiles } from '../lib/use-context-files.js'
import type { OnStarted } from '../lib/started-from.js'
import { StartAgentForm } from './StartAgentForm.js'

/** The Overview's box that starts a session: in the picked project, else in none (`SESSIONS_ID`). */
export function OverviewStart({
  projectId,
  projectName,
  onStarted,
  onPickProject,
}: {
  projectId: string
  projectName: string | null
  onStarted: OnStarted
  /** Another project, or no project (`SESSIONS_ID`), was picked for the session: the Overview shows that project's. */
  onPickProject: (projectId: string) => void
}) {
  const { files, contextSet } = useContextFiles(projectId, null)
  return (
    <StartAgentForm
      onOverview
      projectId={projectId}
      projectName={projectName}
      onAgentStarted={(intent, startedId, runsOn, picks) => onStarted(projectId, intent, startedId, runsOn, picks)}
      files={files}
      context={contextSet.context}
      addContext={contextSet.add}
      removeContext={contextSet.remove}
      toggleContext={contextSet.toggle}
      onPickProject={onPickProject}
    />
  )
}
