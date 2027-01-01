// git-branches' UI part: the package's `./dashboard` export. The project's row in the panel of a
// session's work above its message box (`chat.part` at `work`): the session's branch, while it works whether its
// copy holds changes and "Committing…" while the agent does what its Commit press asked, once
// it has ended what its branch holds, and its next steps there (`chat.handoff`): Commit, Publish
// branch, Merge on this computer, a copy's work brought back to its folder, and uncommitted work
// discarded; a row per copy of a repo the session holds work in after it (there too), and each
// copy by the repository it is a copy of in the Activity panel's Environment (`chat.part` at `environment`);
// Remove session's folder in the session's menu (`chat.menu`); under the box (`composer.control` at
// `context`), after the project, the repos a session works with, each copied into its folder, and
// the branch a session starts from, as Claude Code on the web has them; the Auto menu's Commit and Publish branch
// (`composer.auto`); and the press that brings a project's folder up to its remote
// (`attention.fix`), for the item its Node part says. What it reads and does is its own server
// part's (`../src/server.ts`).
import { defineUiModule, formatBytes, type UiActionAt } from '@openagt/ui/module'
import { FolderX } from 'lucide-react'
import { server } from './calls.js'
import { CopyRepos } from './CopyRepos.js'
import { CopyRows } from './CopyRows.js'
import { handoffActions } from './handoff.js'
import { ProjectRow } from './ProjectRow.js'
import { ReposControl } from './ReposControl.js'
import { StartControl } from './StartControl.js'

/**
 * Remove the copy a finished session kept, beside its size on disk: only what is committed may
 * go, and its branch stays. Not offered while the session works, nor for a session with no copy left.
 */
const removeFolder: UiActionAt<'chat.menu'> = {
  place: 'chat.menu',
  id: 'remove-folder',
  label: 'Remove session’s folder',
  busyLabel: 'Removing…',
  icon: FolderX,
  order: 80,
  async offer(host, on) {
    const kept = await server(host).keptCopy(on.projectId, { sessionId: on.sessionId })
    if (!kept.kept) return undefined
    const size = formatBytes(kept.sizeBytes, '')
    return size ? { note: size, title: `The session’s folder takes ${size} on disk` } : {}
  },
  run: (host, on) => server(host).removeCopy(on.projectId, { sessionId: on.sessionId }),
}

/** Pull: bring the project's folder up to its remote's main branch, the fix of the item that says it is behind. "Update folder" did not say what it does. */
const updateFolder: UiActionAt<'attention.fix'> = {
  place: 'attention.fix',
  id: 'update-folder',
  label: 'Pull',
  busyLabel: 'Pulling…',
  run: async (host, on) => (on.projectId === undefined ? { ok: false, error: 'No project to pull.' } : server(host).updateProjectFolder(on.projectId, {})),
}

export default defineUiModule({
  name: 'git-branches',
  hooks: {
    'ui.view': [
      { place: 'chat.part', at: 'work', id: 'project', order: 10, View: ProjectRow },
      { place: 'chat.part', at: 'work', id: 'copies', order: 20, View: CopyRows },
      { place: 'chat.part', at: 'environment', id: 'copies', order: 20, View: CopyRepos },
      { place: 'composer.control', id: 'repos', at: 'context', order: 20, View: ReposControl },
      { place: 'composer.control', id: 'start-from', at: 'context', order: 30, View: StartControl },
    ],
    'ui.action': [...handoffActions, removeFolder, updateFolder],
    'ui.option': [
      { place: 'composer.auto', id: 'commit', order: 10, label: 'Commit', description: 'The agent commits its work on its branch.' },
      {
        place: 'composer.auto',
        id: 'branch',
        order: 20,
        label: 'Publish branch',
        description: 'The agent commits and pushes its branch.',
        // Without a remote nothing can be published; a session with no project publishes its copies, wherever each is.
        offered: project => project === undefined || project.remote !== undefined,
      },
    ],
  },
})
