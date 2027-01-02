// automation-usage-limits's UI part: the package's `./dashboard` export. Settings › Automation usage limits: what automations
// stop at, on the accounts of this computer, and where the accounts are now. It reads and saves the limits
// through the module's own server part (`../src/server.ts`), in no project.
import { Gauge } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { LimitSettings } from './LimitSettings.js'

export default defineUiModule({
  name: 'automation-usage-limits',
  hooks: {
    'ui.view': [{ place: 'settings.section', id: 'automation-usage-limits', title: 'Automation usage limits', icon: Gauge, order: 20, View: LimitSettings }],
  },
})
