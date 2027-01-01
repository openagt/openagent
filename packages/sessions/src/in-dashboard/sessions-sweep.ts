import { hostname } from 'node:os'
import { dropLeftScratches } from '../folder/scratch.js'
import { errorMessage } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import type { AppContext } from '@openagt/ui/plugin'
import { isPidAlive } from '@openagt/agent-driver'
import { computerBooted, sweep } from '../engine/sweep.js'
import { projectFolders } from '../engine/records.js'

// The sessions with no project work in the sessions home, each in a folder of its own
// (`../folder/session-folders.ts`). A project's sessions are swept by its scheduler; no scheduler runs
// there, so this module sweeps it itself, as its own background work while the app runs. So it
// takes the scratch folders whose checkout went while something the session left running used
// them, once nothing does: any project's session's, as they are all in the sessions home.

/** How often the sessions home is swept for a session whose process died. */
const SWEEP_EVERY_MS = 60_000

/** Sweep the sessions home now and every minute after, and the scratch folders waiting to go, until the app stops (`ui.lifecycle`'s `started`). */
export function sweepSessions(app: Pick<AppContext, 'signal' | 'settings' | 'plugins'>, log: (line: string) => void = console.log): void {
  const home = sessionsHome()
  // A session's record goes to the projects it has copies of too, as its own process writes it.
  const logs = { projects: projectFolders(app.settings) }
  let sweeping: Promise<unknown> = Promise.resolve()
  const once = (): void => {
    sweeping = sweeping
      .then(() => sweep(home, { plugins: app.plugins, host: hostname(), isAlive: isPidAlive, bootedAt: computerBooted(), log, logs }))
      .catch((err: unknown) => log(`[openagent] the sessions home could not be swept: ${errorMessage(err)}`))
      .then(() => dropLeftScratches(home))
      .catch((err: unknown) => log(`[openagent] the scratch folders left in use could not be swept: ${errorMessage(err)}`))
  }
  once()
  const timer = setInterval(once, SWEEP_EVERY_MS)
  timer.unref()
  app.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}
