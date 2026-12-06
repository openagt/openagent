// github-auto-reply's module for the dashboard: the package's `./dashboard` export. A part of a
// session's Activity panel (`chat.activity`): the comments OpenAgent handed the run on GitHub, and
// whether each is answered. It reads them through the package's server part (`../src/server.ts`).
import { defineUiModule } from '@openagt/ui/module'
import { OwedPart } from './OwedPart.js'

export default defineUiModule({
  name: 'github-auto-reply',
  hooks: {
    'ui.view': [{ place: 'chat.activity', id: 'owed', View: OwedPart }],
  },
})
