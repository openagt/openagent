// secure's UI part: the page `/secure` (#2828), named Secure in the sidebar, with the two switches
// that keep agents away from the person's own (Secure Mode and the VM) and what agents can reach
// here; and the red bar across every page while something critical is found (`app.banner`).
import { ShieldCheck } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { SecureBanner } from './SecureBanner.js'
import { SecurePage } from './SecurePage.js'

export default defineUiModule({
  name: 'secure',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'secure', label: 'Secure', icon: ShieldCheck, order: 90, View: SecurePage },
      { place: 'app.banner', id: 'critical', View: SecureBanner },
    ],
  },
})
