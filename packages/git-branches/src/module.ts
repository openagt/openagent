import type { GitRunner } from '@openagt/git'
import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { inDashboard } from './in-dashboard.js'
import { inSession } from './in-session.js'

/** git-branches, the module: a session of a project works in a checkout and on a branch of its own, with copies of the other repos it is given (`inSession`), and the dashboard shows what they hold (`inDashboard`). `git`, for a test. */
export function gitBranchesModule({ git }: { git?: GitRunner } = {}) {
  return defineModule<SessionPlugin & UiPlugin>({ name: 'git-branches', sessions: inSession(git), ui: inDashboard(git) })
}

export default gitBranchesModule()
