// The designs' module for the dashboard: the package's `./dashboard` export. The Designs page, at
// `/designs`: every design of the project's repository and of its sessions, a card each, and a
// design open on a canvas with pan and zoom; a Designs tab beside a session's chat, its designs
// live as its agent writes them; a card in the chat under each step that put a design; and a
// comment sent to the agent as one short row of the chat. It reads the designs through its server
// part (`../src/server.ts`), and picks a board through it.
import { Palette } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { DesignsModulePage } from './DesignsModulePage.js'
import { DesignsPane } from './DesignsPane.js'
import { answeredIn, sentAsk } from '../src/ask.js'
import { AskRow } from './AskRow.js'
import { DesignCallCards } from './CallCards.js'

export default defineUiModule({
  name: 'designs',
  hooks: {
    'ui.view': [
      // Under Tickets, the last of the pages at the order every other leaves unsaid.
      { place: 'app.page', id: 'designs', label: 'Designs', icon: Palette, order: 60, View: DesignsModulePage },
      { place: 'chat.pane', id: 'designs', label: 'Designs', icon: Palette, View: DesignsPane },
      { place: 'chat.call', id: 'designs', command: 'designs', View: DesignCallCards },
      {
        place: 'chat.message',
        id: 'designs',
        sent: text => sentAsk(text) !== undefined,
        // Answered in the comment's thread, which the row shows: the chat does not say the answer a second time.
        answered: (text, calls) => {
          const sent = sentAsk(text)
          return sent !== undefined && answeredIn(calls, sent.folder, sent.id)
        },
        View: AskRow,
      },
    ],
  },
})
