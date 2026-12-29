#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { runCli } from '@openagt/ui/cli'
import { DEMO_UPDATES_ENV, demoUpdates } from './fake-updates.js'

// The demo's `openagent` (`demo.ts`): the dashboard's command (`@openagt/ui`) as a distribution runs it, with the demo's
// distribution, whose runs are scripted (`distribution.ts`), and its updates scripted too
// (`fake-updates.ts`): a git checkout's, or an install from npm's. Exited outright once the command
// is done, as OpenAgent's own is (`bin.ts`).
const install = process.env[DEMO_UPDATES_ENV]
runCli(process.argv.slice(2), {
  distribution: fileURLToPath(new URL('./distribution.js', import.meta.url)),
  sessions: async plugins => (await import('./fake-runs.js')).scriptedSessions(plugins),
  updates: demoUpdates(install === 'npm' ? 'npm' : 'checkout', install !== undefined),
})
  .then(code => process.exit(code))
  .catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
