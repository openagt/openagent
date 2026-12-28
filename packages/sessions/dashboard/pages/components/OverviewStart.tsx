import { useContextFiles } from '../lib/use-context-files.js'
import type { UiOverviewStartProps } from '@openagt/ui/module'
import { StartAgentForm } from './StartAgentForm.js'

/** The Overview's box that starts a session: in the picked project, else in none (`SESSIONS_ID`). */
export function OverviewStart({
  projectId,
  projectName,
  onStarted,
  onPickProject,
}: UiOverviewStartProps) {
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
