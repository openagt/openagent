// github-auto-reply's module for the dashboard: the package's `./dashboard` export. A part of a
// session's Activity panel (`chat.part` at `activity`): the comments OpenAgent handed the session on GitHub, and
// whether each is answered. It reads them through the package's server part (`../src/server.ts`). And reply's prompt as
// cards, each comment, red check and new issue its output brought (`chat.promptCards`).
import { defineUiModule } from '@openagt/ui/module'
import { OwedPart } from './OwedPart.js'
import { replyCards } from './prompt-cards.js'

export default defineUiModule({
  name: 'github-auto-reply',
  hooks: {
    'ui.view': [{ place: 'chat.part', at: 'activity', id: 'owed', View: OwedPart }],
    'ui.option': [{ place: 'chat.promptCards', id: 'reply', cards: replyCards }],
  },
})
