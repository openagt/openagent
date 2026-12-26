// projects' UI part: the package's `./dashboard` export. The list of where a session works, the left
// column of the menu under the launcher's box, with the repos on this computer among every module's (`composer.where`), and the
// same list as the sidebar's project select (`sidebar.project`); the panel that makes a repo a
// project, for another module's menu (`project.add`); "Remove
// project…" in a project's menu; what fixes "Add your first project" (`app.attention`);
// Settings › Repos, the folders searched for repos; Settings › Project › General, a project's
// name, description, logo and repos (`PROJECT_SETTINGS`); the Overview's Projects card, what each
// project is and where it lives (#2536); and a disk almost full, as a notice there (#2608). Its reads and writes are its own server part's
// (`../src/server.ts`), this computer's.
import { useRef } from 'react'
import { defineUiModule, PROJECT_SETTINGS, useModuleHost } from '@openagt/ui/module'
import { FolderSearch, SlidersHorizontal, Trash2 } from 'lucide-react'
import { ADD_PROJECT } from '../src/attention.js'
import { AddProjectPanel } from './AddProjectPanel.js'
import { DiskNotice } from './DiskNotice.js'
import { ProjectInfoCard } from './ProjectInfoCard.js'
import { AddProjectDialog, ProjectControl, SidebarProject, reposHere } from './ProjectPicker.js'
import { ProjectSettings } from './ProjectSettings.js'
import { RemoveProjectDialog } from './RemoveProjectDialog.js'
import { RepoFolders } from './RepoFolders.js'

/** "Add your first project"'s press: the Add a project dialog, saying what adding one does. The project added is shown. */
function AddFirstProject({ onDone }: { onDone(): void }) {
  const opener = useRef<HTMLElement>(null)
  const host = useModuleHost()
  const show = (projectId: string) => {
    onDone()
    host.openProject(projectId)
  }
  return <AddProjectDialog opener={opener} effects onAdded={show} onClose={onDone} />
}

export default defineUiModule({
  name: 'projects',
  hooks: {
    'ui.view': [
      // The left column of the box's menu: where the session works.
      { place: 'composer.control', id: 'project', at: 'project', View: ProjectControl },
      { place: 'sidebar.project', id: 'project', View: SidebarProject },
      { place: 'settings.section', id: 'repos', title: 'Repos', icon: FolderSearch, order: 60, View: RepoFolders },
      // A project's first tab: the project itself, its name, logo and repos, and Remove project at its foot.
      { place: 'settings.section', id: PROJECT_SETTINGS, title: 'General', icon: SlidersHorizontal, order: 0, project: true, View: ProjectSettings },
      // Right after "Waiting on human" (5, two thirds wide), in the third beside it.
      { place: 'overview.card', id: 'project-info', label: 'Projects', order: 6, width: '1/3', minWidth: '1/4', View: ProjectInfoCard },
      { place: 'overview.card', notice: true, id: 'low-disk', View: DiskNotice },
    ],
    'ui.action': [
      // Last, and apart: the one item of the project's menu that takes something away.
      { place: 'project.menu', id: 'remove', label: 'Remove project…', icon: Trash2, order: 1000, offer: () => ({ danger: true }), Dialog: RemoveProjectDialog },
      { place: 'attention.fix', id: ADD_PROJECT, label: 'Add a project', Dialog: AddFirstProject },
    ],
    'ui.option': [
      { place: 'composer.where', id: 'this-computer', label: 'Repos', loadingWords: 'Looking for repos on this computer…', order: 0, repos: reposHere },
      // A repo only at an address, made a project where another module's menu picks it: the Repos menu's.
      { place: 'project.add', id: 'add', Panel: AddProjectPanel },
    ],
  },
})
