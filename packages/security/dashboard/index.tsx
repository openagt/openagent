// security's UI part: the page `/secure` (#2828), named Security in the sidebar. What every module
// warns of, and the two switches that keep agents away from the person's own: Secure Mode and the VM.
import { ShieldCheck } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { SecurePage } from './SecurePage.js'

export default defineUiModule({
  name: 'security',
  hooks: {
    'ui.view': [{ place: 'app.page', id: 'secure', label: 'Security', icon: ShieldCheck, order: 90, View: SecurePage }],
  },
})
