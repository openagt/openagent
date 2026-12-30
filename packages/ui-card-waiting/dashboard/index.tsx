// ui-card-waiting's UI part: the package's `./dashboard` export. The Overview's card of what waits
// on the person, "Waiting on human" (#632/#1139, #2394): the `waiting` items of `ui.attention` in the
// projects the Overview shows, as the shell read them once for every part that shows them. It is
// the card of what needs the person: the first steps of a new install stand under it.
import { CARD_ORDER, defineUiModule } from '@openagt/ui/module'
import { WaitingOnHuman } from './WaitingOnHuman.js'

export default defineUiModule({
  name: 'ui-card-waiting',
  hooks: {
    'ui.view': [{ place: 'overview.card', id: 'waiting', label: 'Waiting on human', width: '2/3', minWidth: '1/2', order: CARD_ORDER.URGENT, needsYou: true, View: WaitingOnHuman }],
  },
})
