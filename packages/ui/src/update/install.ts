import type { OpenAgentPackage } from '../version.js'
import { checkoutOf, checkoutSource, runningFolder } from './checkout.js'
import { LAUNCHER_BRANCHES_ENV } from './launcher.js'
import { releaseSource, runningRelease } from './release.js'
import type { UpdateSource } from './source.js'

/**
 * How OpenAgent is installed decides where its updates come from (`source.ts`): its package in a
 * git checkout follows GitHub main; anywhere else (a `node_modules`), npm's releases. Either way
 * its launcher starts it from what it was installed as, and runs the update it points at.
 */

/** Where OpenAgent's launcher starts from, and the folder it runs from there: the checkout and its build, or the installed package and its release. */
export interface Launched {
  home: string
  folder: (home: string) => Promise<string>
}

/** The launcher's start of the OpenAgent package `own`. */
export function launchedOf(own: OpenAgentPackage): Launched {
  const checkout = checkoutOf(own.dir)
  return checkout !== undefined ? { home: checkout, folder: runningFolder } : { home: own.dir, folder: runningRelease }
}

/** The updates of the OpenAgent package `own` that runs, started from `home` (its launcher's; what it is installed as, when unsaid). */
export function updateSourceOf(own: OpenAgentPackage, home?: string, env: NodeJS.ProcessEnv = process.env): UpdateSource {
  const checkout = checkoutOf(own.dir)
  if (checkout !== undefined) return checkoutSource({ home: home ?? checkout, running: checkout, launcherRunsBranches: env[LAUNCHER_BRANCHES_ENV] === '1' })
  return releaseSource({ home: home ?? own.dir, running: own })
}
