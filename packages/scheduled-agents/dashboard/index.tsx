// The scheduler's module for the dashboard: the package's `./dashboard` export. It adds the
// Automations page and the Automations card of the Overview. Its data is the `scheduler`
// command's own, run in each project by the dashboard: `status` to read; `switch`, `pace`, `agents`, `agent`, `model`,
// `publish`, `add`, `edit` and `remove` to save; `show` to open an automation, `try` and `write-line`
// for its shell line, and `now` to start a row at once.
import { CalendarClock } from 'lucide-react'
import { CARD_ORDER, defineUiModule } from '@openagt/ui/module'
import { AutomationsPage } from './AutomationsPage.js'
import { SchedulerCard } from './SchedulerCard.js'

export default defineUiModule({
  name: 'scheduled-agents',
  hooks: {
    'ui.view': [
      { place: 'app.page', id: 'automations', label: 'Automations', icon: CalendarClock, View: AutomationsPage },
      { place: 'overview.card', id: 'scheduler', label: 'Automations', order: CARD_ORDER.DAILY, View: SchedulerCard },
    ],
  },
})
