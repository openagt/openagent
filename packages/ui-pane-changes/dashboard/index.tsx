// The Changes module for the dashboard: the package's `./dashboard` export, built into OpenAgent
// and loaded for every project. It adds one pane beside the chat: only the files that changed, a
// run's, kept after its work is merged, or the project folder's own. And, on a working run's page,
// the count of files it has changed so far, in the bar above the message box. Its data is its own
// server part's reads (`../src/server.ts`).
import type {} from '@openagt/sessions-ui/parts'
import { defineUiModule } from '@openagt/ui/module'
import { FileDiff } from 'lucide-react'
import { ChangesPanel } from './ChangesPanel.js'
import { ChangesSummary } from './ChangesSummary.js'

export default defineUiModule({
  name: 'ui-pane-changes',
  hooks: {
    'ui.view': [
      { place: 'chat.pane', id: 'changes', label: 'Changes', icon: FileDiff, changes: true, View: ChangesPanel },
      { place: 'chat.part', at: 'summary', id: 'changes', View: ChangesSummary },
    ],
  },
})
