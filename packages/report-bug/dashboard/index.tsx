// report-bug's UI part: the package's `./dashboard` export (Rom's #2768). A "Report a bug" press on
// the rail of every page, over Search and Settings: its panel takes a title, a text and pictures of
// the dashboard, as Brillout's mock has it ("Report a bug: capture, draw, post").
import { Bug } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { ReportBugPress } from './ReportBugPress.js'

export default defineUiModule({
  name: 'report-bug',
  hooks: {
    'ui.view': [{ place: 'rail.press', id: 'report-bug', label: 'Report a bug', icon: Bug, View: ReportBugPress }],
  },
})
