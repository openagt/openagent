import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { OPENAGENT_DIR } from '@openagt/plugins'

// The sessions home: where the sessions with no project work, each in a folder of its own
// (`@openagt/local-data`'s `sessionsHome`, git-branches' session folders). OpenAgent keeps it as it keeps a project: its `.openagent/`
// folder. The module whose sessions work there sweeps it (`ui.lifecycle`).

/** The sessions home made ready for sessions, also when it was removed since OpenAgent started: its `.openagent/` folder. Answers the home. */
export async function readySessionsHome(home: string): Promise<string> {
  await mkdir(join(home, OPENAGENT_DIR), { recursive: true })
  return home
}
