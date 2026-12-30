// usage-limit's UI part: the package's `./dashboard` export. Settings › Usage limit: where automations
// stop on every account of this computer, and where each account stands. It reads and saves the line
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
