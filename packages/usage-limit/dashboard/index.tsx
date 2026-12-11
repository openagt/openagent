// usage-limit's UI part: the package's `./dashboard` export. The stop line on the Overview's usage
// card, with its handle, and Settings › Usage limit, the same line as a number. Both read and save
// it through the module's own server part (`../src/server.ts`), in no project.
import { Gauge } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { LimitSettings } from './LimitSettings.js'
import { StopLine } from './StopLine.js'

export default defineUiModule({
  name: 'usage-limit',
  hooks: {
    'ui.view': [
      { place: 'settings.section', id: 'usage-limit', title: 'Usage limit', icon: Gauge, order: 20, View: LimitSettings },
      { place: 'usage.line', id: 'stop-line', View: StopLine },
    ],
  },
})
