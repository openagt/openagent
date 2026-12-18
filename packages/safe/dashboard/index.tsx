// safe's UI part: the page `/safe` (#2828), named Safe in the sidebar, with the two switches
// that keep agents away from the person's own (Safe Mode and the VM) and what agents can reach
// here; and the red bar across every page while something critical is found (`app.banner`).
import { ShieldCheck } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { SafeBanner } from './SafeBanner.js'
import { SafePage } from './SafePage.js'

export default defineUiModule({
  name: 'safe',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'safe', label: 'Safe', icon: ShieldCheck, order: 90, View: SafePage },
      { place: 'app.banner', id: 'critical', View: SafeBanner },
    ],
  },
})
