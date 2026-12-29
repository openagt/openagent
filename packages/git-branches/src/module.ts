import type { GitRunner } from '@openagt/git'
import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { inSession } from './in-session.js'

/** git-branches, the module: a session of a project works in a checkout and on a branch of its own, with copies of the other repos it is given (`inSession`). `git`, for a test. */
export function gitBranchesModule({ git }: { git?: GitRunner } = {}) {
  return defineModule<SessionPlugin>({ name: 'git-branches', sessions: inSession(git) })
}

export default gitBranchesModule()
