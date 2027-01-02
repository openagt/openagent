// github-auto-reply's module for the dashboard: the package's `./dashboard` export. A part of a
// session's Activity panel (`chat.part` at `activity`): the comments OpenAgent handed the session on GitHub, and
// whether each is answered. It reads them through the package's server part (`../src/server.ts`). And reply's prompt as
// cards, each comment, red check, new issue and new discussion its output brought (`chat.promptCards`). And Settings › Auto
// reply: what agents do with nobody asking, in each repo.
import { Reply } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { AutoReplySettings } from './AutoReplySettings.js'
import { OwedPart } from './OwedPart.js'
import { replyCards } from './prompt-cards.js'

export default defineUiModule({
  name: 'github-auto-reply',
  hooks: {
    'ui.view': [
      { place: 'chat.part', at: 'activity', id: 'owed', View: OwedPart },
      // Of this computer's repos, all on one page, though the plugin is kept per project.
      { place: 'settings.section', id: 'auto-reply', title: 'Auto reply', icon: Reply, order: 21, person: true, View: AutoReplySettings },
    ],
    'ui.option': [{ place: 'chat.promptCards', id: 'reply', cards: replyCards }],
  },
})
