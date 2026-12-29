// usage-limit's UI part: the package's `./dashboard` export. The stop line on the Overview's usage
// card, with its handle, and Settings › Usage limit, the same line as a number. Both read and save
// it through the module's own server part (`../src/server.ts`), in no project.
import { Gauge } from 'lucide-react'
// It declares the usage card's place, `usage.line`.
import type {} from '@openagt/sessions-ui/parts'
import { defineUiModule } from '@openagt/ui/module'
import { LimitSettings } from './LimitSettings.js'
import { MAX_SPEND_OFFSET } from '../src/line.js'
import { readLine, saveLine } from './line.js'

export default defineUiModule({
  name: 'usage-limit',
  hooks: {
    'ui.view': [
      { place: 'settings.section', id: 'usage-limit', title: 'Usage limit', icon: Gauge, order: 20, View: LimitSettings },
    ],
    'ui.option': [{ place: 'usage.line', id: 'stop-line', label: 'Automations stop at', read: readLine, move: saveLine, reach: MAX_SPEND_OFFSET }],
  },
})
