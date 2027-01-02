// usage-limit's UI part: the package's `./dashboard` export. Settings › Usage limit: what automations
// stop at, on the accounts of this computer, and where the accounts are now. It reads and saves the limits
// through the module's own server part (`../src/server.ts`), in no project.
import { Gauge } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { LimitSettings } from './LimitSettings.js'

export default defineUiModule({
  name: 'usage-limit',
  hooks: {
    'ui.view': [{ place: 'settings.section', id: 'usage-limit', title: 'Usage limit', icon: Gauge, order: 20, View: LimitSettings }],
  },
})
