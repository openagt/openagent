// discover's UI part: the package's `./dashboard` export (Rom's #2450). Tips on what OpenAgent can
// do that is easy to miss: one Overview card of the next three, and one page of them all, which the card leads to (no row, no press: Rom, 12-02, "zero open questions" in a UI). What the
// person opened is read and saved through its own server part (`../src/server.ts`).
import { Compass } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { DiscoverCard } from './DiscoverCard.js'
import { DiscoverPage } from './DiscoverPage.js'

export default defineUiModule({
  name: 'discover',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'discover', label: 'Discover', icon: Compass, unlisted: true, View: DiscoverPage },
      // After the hot tickets, before the queue (its order, and first by its package's name): a third beside what is at work, or beside the queue.
      { place: 'overview.card', id: 'tips', label: 'Discover', order: 8, width: '1/3', minWidth: '1/4', View: DiscoverCard },
    ],
  },
})
