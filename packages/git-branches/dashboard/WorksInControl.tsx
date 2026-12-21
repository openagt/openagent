import { useEffect } from 'react'
import { FolderGit2 } from 'lucide-react'
import { Segmented, SetupRow, SetupSaid, type UiComposerControlProps } from '@openagt/ui/module'

// Where a session works, a row of the box's menu (`composer.control` at `context`), before the
// branch it starts from: in the project's own folder, as a coding agent started there by hand
// does, or on a branch of its own, in a checkout of its own. The daemon that starts the session
// decides it from the picks made (`UiComposerControlProps.worksIn`), so the row says what will
// happen; a pick holds for the project's next sessions. Not drawn where there is nothing to pick:
// no project, another host, a machine shared by a team. A session's menu says where it works.

const FOLDER = 'Project’s folder'

export function WorksInControl(props: UiComposerControlProps) {
  const { worksIn, pickWorksIn, say, busy } = props
  const inLauncher = props.in === 'launcher' && worksIn !== undefined
  const said = !inLauncher ? undefined : worksIn.place === 'folder' ? 'In the project’s folder' : 'On its own branch'
  useEffect(() => say(said !== undefined ? { words: said } : undefined), [said, say])
  if (props.in === 'session') return props.recorded?.['git-branches']?.worksIn === 'folder' ? <SetupSaid icon={<FolderGit2 aria-hidden />} label="Works in" value={FOLDER} tip="It works on your files as they are, on the branch you have out" /> : null
  if (!inLauncher) return null
  return (
    <SetupRow icon={<FolderGit2 aria-hidden />} label="Works in" {...(worksIn.why !== undefined ? { note: worksIn.why } : {})}>
      <Segmented
        size="sm"
        label="Works in"
        value={worksIn.place}
        disabled={busy || worksIn.why !== undefined}
        options={[
          { value: 'folder', label: FOLDER, description: 'It works on your files as they are, with your uncommitted changes. No branch, no commit.' },
          { value: 'branch', label: 'Its own branch', description: 'It works in a checkout of its own, on a new branch. Your files stay as they are.' },
        ]}
        onChange={place => pickWorksIn?.(place)}
      />
    </SetupRow>
  )
}
