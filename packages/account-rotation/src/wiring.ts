import type { PackagePlugins } from '@openagt/plugins'
import { loginWiring, type LoginWiring } from '@openagt/sessions'
import { addingPath, startAddingProcess } from './adding.js'
import { rotatingAccounts } from './given.js'

// What adding an account reaches for beyond reading the accounts (sessions' `LoginWiring`): the file a sign-in says
// how it goes in, and the process it runs in. The accounts read are this plugin's own, whether it is on or not: its
// command and its card list what it keeps. The modules that use it take it as a value, so a test hands them its
// own; only this one knows the real ones.

/** What adding, removing and reading the accounts reach for, swapped in tests. */
export interface AddingWiring extends LoginWiring {
  /** No browser on this computer: a Linux computer with no display. The person signs in on another device. */
  headless: () => boolean
  /** Where a list's sign-in says how it goes. */
  addingPath: (list: string) => string
  /** Start a list's sign-in, on its own: what the sign-in itself runs is `signIn` (`login.ts`). */
  startAdding: (list: string, name: string) => void
  /** This process, as a sign-in says it runs in it. */
  ownPid: () => number
  /** Whether a sign-in's process is still there. */
  isRunning: (pid: number) => boolean
  /** Stop a sign-in's process. */
  stopAdding: (pid: number) => void
}

/** The logins of the user `env` is, on the coding agents of `plugins`, and the accounts this plugin keeps beside them. */
export function addingWiring(plugins: PackagePlugins, env: NodeJS.ProcessEnv = process.env): AddingWiring {
  return {
    ...loginWiring(plugins, env),
    accounts: async (list, caller) => rotatingAccounts.of(list, caller, env),
    headless: () => process.platform === 'linux' && !env['DISPLAY'] && !env['WAYLAND_DISPLAY'],
    addingPath: list => addingPath(list, env),
    startAdding: (list, name) => startAddingProcess(list, name, env),
    ownPid: () => process.pid,
    isRunning: pid => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    },
    stopAdding: pid => {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // Gone already.
      }
    },
  }
}
