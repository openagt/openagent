import { useContextFiles } from '../lib/use-context-files.js'
import type { UiOverviewStartProps } from '@openagt/ui/module/sessions'
import { StartSessionForm } from './StartSessionForm.js'

/** The Overview's box that starts a session: in the picked project, else in none (`SESSIONS_ID`). */
export function OverviewStart({
  projectId,
  projectName,
  onStarted,
  onPickProject,
}: UiOverviewStartProps) {
  const { files, contextSet } = useContextFiles(projectId, null)
  return (
    <StartSessionForm
      onOverview
      projectId={projectId}
      projectName={projectName}
      onSessionStarted={(intent, startedId, picks) => onStarted(projectId, intent, startedId, picks)}
      files={files}
      context={contextSet.context}
      addContext={contextSet.add}
      removeContext={contextSet.remove}
      toggleContext={contextSet.toggle}
      onPickProject={onPickProject}
    />
  )
}
