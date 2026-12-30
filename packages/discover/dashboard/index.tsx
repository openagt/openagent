// discover's UI part: the package's `./dashboard` export (Rom's #2450). Tips on what OpenAgent can
// do that is easy to miss: one Overview card of the next three, and one page of them all, which the card leads to (no row, no press: Rom, 12-02, "zero open questions" in a UI). What the
// person opened is read and saved through its own server part (`../src/server.ts`).
import { Compass } from 'lucide-react'
import { CARD_ORDER, defineUiModule } from '@openagt/ui/module'
import { DiscoverCard } from './DiscoverCard.js'
import { DiscoverPage } from './DiscoverPage.js'

export default defineUiModule({
  name: 'discover',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'discover', label: 'Discover', icon: Compass, unlisted: true, View: DiscoverPage },
      // In the third beside "Waiting on human", so a new user does not skip it (#3327); gone once every tip is opened, its room "Waiting on human"'s.
      { place: 'overview.card', id: 'tips', label: 'Discover', order: CARD_ORDER.MUST_SEE, width: '1/3', minWidth: '1/4', View: DiscoverCard },
    ],
  },
})
