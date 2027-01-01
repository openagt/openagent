import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { sep } from 'node:path'
import { foldersOf } from '@openagt/local-data'
import { teamPath } from '@openagt/team'
import type { KeptData, UiPlugin } from '../plugin.js'
import { registryPath } from '../registry.js'
import { peopleDir } from '../team/preferences.js'
import { stateFolder } from '../update/checkout.js'
import type { CliIO } from './cli.js'

// What `openagent --uninstall` leaves of the person's on this computer (#3453): it names each file and
// folder there is, and deletes them only once the person says so.

/** What is the shell's own; each module names its own (`ui.uninstall.keeps`). */
function ownData(env: NodeJS.ProcessEnv): KeptData[] {
  const { personal, computer } = foldersOf(env)
  return [
    { path: personal, holds: 'session logs, tickets, designs and settings' },
    { path: computer, holds: 'settings of this computer' },
    { path: registryPath(env), holds: 'your list of projects' },
    { path: teamPath(env), holds: 'your team' },
    { path: peopleDir(env), holds: "your teammates' settings" },
    { path: stateFolder(env), holds: 'builds of OpenAgent' },
  ]
}

/** What OpenAgent keeps of the person's that is on this computer now. */
export function keptData(modules: readonly Partial<UiPlugin>[], env: NodeJS.ProcessEnv = process.env): KeptData[] {
  return [...ownData(env), ...modules.flatMap(module => module.ui?.uninstall?.keeps?.() ?? [])].filter(({ path }) => existsSync(path))
}

/** A path as a person writes it: `~` for their home folder. */
function short(path: string, home = homedir()): string {
  return path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path
}

/**
 * Names what is `kept`, and deletes it once the person says yes. Anything else keeps it: Enter, a
 * terminal closed, and a run with nobody to ask, such as a script's. The exit code: 1 when
 * something could not be deleted.
 */
export async function offerToDelete(kept: readonly KeptData[], io: CliIO): Promise<number> {
  if (kept.length === 0) return 0
  const width = Math.max(...kept.map(({ path }) => short(path).length))
  io.out('  Your OpenAgent data is still on this computer:')
  for (const { path, holds } of kept) io.out(`    ${short(path).padEnd(width)}  ${holds}`)
  const answer = await io.ask?.("  Delete it too? This can't be undone. [y/N] ")
  if (answer === undefined || !/^y(es)?$/i.test(answer.trim())) {
    io.out('◆ Your data is kept. To delete it later, delete these files and folders.')
    return 0
  }
  let code = 0
  for (const { path } of kept) {
    try {
      await rm(path, { recursive: true, force: true, maxRetries: 3 })
    } catch (err) {
      io.err(`Could not delete ${short(path)}: ${err instanceof Error ? err.message : String(err)}`)
      code = 1
    }
  }
  if (code === 0) io.out('◆ Your data is deleted.')
  return code
}
