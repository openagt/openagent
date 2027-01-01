// safe's UI part: Settings › Safe (#2828, #2914), with the two switches
// that keep agents away from the person's own (Safe Mode and the VM) and what agents can reach
// here; and the red bar across every page while something critical is found (`app.banner`).
import { ShieldCheck } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { ghSignOutAction } from './GhSignOut.js'
import { SafeBanner } from './SafeBanner.js'
import { SafeSettings } from './SafeSettings.js'

export default defineUiModule({
  name: 'safe',
  hooks: {
    'ui.view': [
      { place: 'settings.section', id: 'safe', title: 'Safe', icon: ShieldCheck, order: 43, View: SafeSettings },
      { place: 'app.banner', id: 'critical', View: SafeBanner },
    ],
    'ui.action': [ghSignOutAction],
  },
})
