// github-auto-reply's module for the dashboard: the package's `./dashboard` export. A part of a
// session's Activity panel (`chat.part` at `activity`): the comments OpenAgent handed the run on GitHub, and
// whether each is answered. It reads them through the package's server part (`../src/server.ts`). And what the
// reply row's check printed, read into each comment, red check and new issue the scheduler's message brought (`chat.scheduled`).
import { defineUiModule } from '@openagt/ui/module'
import { OwedPart } from './OwedPart.js'
import { replyItems } from './scheduled.js'

export default defineUiModule({
  name: 'github-auto-reply',
  hooks: {
    'ui.view': [{ place: 'chat.part', at: 'activity', id: 'owed', View: OwedPart }],
    'ui.option': [{ place: 'chat.scheduled', id: 'reply', commands: ['reply'], read: replyItems }],
  },
})
