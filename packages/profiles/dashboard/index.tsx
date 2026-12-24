// profiles' UI part: the package's `./dashboard` export. Settings › Agent profiles; the first line of a session's setup in the menu under the message box,
// which picks the profile it is on, and the way from the end of the menu's picks to what every session starts with. What it reads and saves is its own
// server part's (`../src/server.ts`).
import { defineUiModule } from '@openagt/ui/module'
import { IdCard } from 'lucide-react'
import { PROFILES_SETTINGS } from './calls.js'
import { EditDefaults, ProfileControl } from './ProfileControl.js'
import { ProfilesSettings } from './ProfilesSettings.js'

export default defineUiModule({
  name: 'profiles',
  hooks: {
    'ui.view': [
      { place: 'settings.section', id: PROFILES_SETTINGS, title: 'Agent profiles', icon: IdCard, order: 15, View: ProfilesSettings },
      { place: 'composer.control', id: 'profile', at: 'setup', order: 10, View: ProfileControl },
      { place: 'composer.control', id: 'defaults', at: 'context', order: 90, View: EditDefaults },
    ],
  },
})
