// computer-resources' UI part: the package's `./dashboard` export (#3340). How much of this computer its agents use: a card
// on the Overview of every project, right under what works and what was left running, and the page of the past months it leads to.
import { Cpu } from 'lucide-react'
import { CARD_ORDER, defineUiModule } from '@openagt/ui/module'
import { ComputerCard } from './ComputerCard.js'
import { ComputerPage } from './ComputerPage.js'

export default defineUiModule({
  name: 'computer-resources',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'computer', label: 'This computer', icon: Cpu, unlisted: true, View: ComputerPage },
      { place: 'overview.card', id: 'this-computer', label: 'This computer', order: CARD_ORDER.HOURLY + 20, width: '1', minWidth: '1/3', showOnlyWhenNoProjectSelected: true, View: ComputerCard },
    ],
  },
})
