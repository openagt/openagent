// skills' UI part: the package's `./dashboard` export. The `/skills` page: the skills installed on
// the computer, which it installs, updates and removes, and each project's own skills, listed as its
// repository keeps them. The gear's Skills line under the message box, after the profile's: the
// plugins a run goes without, the installed skills it gets and the project skills it gets. And the
// project's command skills, which the message box offers in its `/` menu and its Commands menu.
// What it reads is its own server part's (`../src/server.ts`).
import { defineUiModule } from '@openagt/ui/module'
import { GraduationCap } from 'lucide-react'
import { readCommands } from './calls.js'
import { SkillsControl } from './SkillsControl.js'
import { SkillsPage } from './SkillsPage.js'

export default defineUiModule({
  name: 'skills',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'skills', label: 'Skills', icon: GraduationCap, order: 70, View: SkillsPage },
      { place: 'composer.control', id: 'skills', at: 'setup', order: 20, View: SkillsControl },
    ],
    'ui.option': [{ place: 'composer.commands', id: 'commands', list: (host, projectId) => readCommands(host, projectId) }],
  },
})
