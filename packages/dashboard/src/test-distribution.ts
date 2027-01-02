import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openSessions } from '@openagt/sessions'
import { sessionsWith } from '@openagt/sessions/module'
import type { DashboardDistribution } from '@openagt/ui/cli'
import DISTRIBUTION from './distribution.js'

/** What a resume in a test is written down as, one line per resume in the project's {@link RESUMED_FILE}: the session, its text and its answer, and `inbox` for one that goes on with what waits for it. */
export const RESUMED_FILE = 'resumed.txt'

/**
 * OpenAgent's own distribution for the tests of the dashboard's calls (`test-support.ts`), with the processes of
 * this computer's sessions stood in for: a start is refused, as no agent provider may start in a test; a resume is
 * written down in the project's {@link RESUMED_FILE}, `<id>|<text>|<answer>|<inbox>`, once the session's record is found.
 */
const TEST: DashboardDistribution = DISTRIBUTION.map(item =>
  item.package === '@openagt/sessions'
    ? {
        ...item,
        module: sessionsWith({
          open: plugins =>
            openSessions({
              plugins,
              spawnSession: async () => {
                throw new Error('not wired in this test')
              },
              spawnResume: async (repo, run) => appendFile(join(repo, RESUMED_FILE), `${run.id}|${run.text ?? ''}|${run.answer ?? ''}|${run.inbox ? 'inbox' : ''}\n`),
              ready: async () => ({ problems: [], warnings: [] }),
              loginFor: async () => undefined,
            }),
        }),
      }
    : item,
)

export default TEST
