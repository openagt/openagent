// profiles' UI part: the package's `./dashboard` export. Settings › Profiles; the gear's first line under the message box, which picks the profile of
// every next run; and the Overview's line on the profiles. What it reads and saves is its own
// server part's (`../src/server.ts`).
import { defineUiModule } from '@openagt/ui/module'
import { Bot } from 'lucide-react'
import { PROFILES_SETTINGS } from './calls.js'
import { ProfileControl } from './ProfileControl.js'
import { ProfilesSettings } from './ProfilesSettings.js'
import { ProfilesPart } from './ProfilesPart.js'

export default defineUiModule({
  name: 'profiles',
  hooks: {
    'ui.view': [
      { place: 'settings.section', id: PROFILES_SETTINGS, title: 'Profiles', icon: Bot, order: 15, View: ProfilesSettings },
      { place: 'composer.control', id: 'profile', at: 'setup', order: 10, View: ProfileControl },
      { place: 'overview.line', id: 'profiles', label: 'Agent profiles', order: 4, View: ProfilesPart },
    ],
  },
})
