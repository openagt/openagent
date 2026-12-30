// cleanup's UI part: the package's `./dashboard` export. One entry of Settings, Cleanup: what is deleted to free
// disk space, what was, and a press to clean up now.
import { defineUiModule } from '@openagt/ui/module'
import { Eraser } from 'lucide-react'
import { CleanupSettings } from './CleanupSettings.js'

export default defineUiModule({
  name: 'cleanup',
  hooks: {
    'ui.view': [{ place: 'settings.section', id: 'cleanup', title: 'Cleanup', icon: Eraser, order: 44, View: CleanupSettings }],
  },
})
