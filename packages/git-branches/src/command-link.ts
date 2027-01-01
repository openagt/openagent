import { lstat, readlink, stat, unlink } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute } from 'node:path'

/**
 * The commands of a session's skills, on its agent's PATH: a skill's text runs its command by its name
 * (`tickets list`, `branches rename <name>`), and the agent finds it in the folder of the package
 * that ships it, the very copy that made its checkout, with nothing downloaded.
 *
 * Never in the checkout's `node_modules/.bin`: the project's own package manager (pnpm, npm, yarn,
 * bun) rewrites that folder on every install, and an agent that installed the project's packages
 * lost its tools there, then asked npm for packages that are not on it. Nor anywhere else in the
 * checkout: nothing of the session's tools is in the project's files.
 */

/** A package whose commands a session's agent is given: its name, its directory (the one holding its `package.json`), and its commands, each a name and its script. */
export interface PackageLink {
  name: string
  dir: string
  bins: Readonly<Record<string, string>>
}

/** The folders that hold `packages`' commands, each once, in the order given. */
export function commandDirs(packages: readonly PackageLink[]): string[] {
  return [...new Set(packages.flatMap(pkg => Object.values(pkg.bins).map(script => dirname(script))))]
}

/**
 * `path` (a PATH's value) with the folders of `packages`' commands before it: the agent's command
 * of a name is the session's, whatever else on this computer is called so. A folder already on it moves
 * to the front, so a session's PATH does not grow with each leg that sets it again.
 */
export function pathWithCommands(packages: readonly PackageLink[], path: string | undefined): string {
  const dirs = commandDirs(packages)
  const rest = (path ?? '').split(delimiter).filter(entry => entry !== '' && !dirs.includes(entry))
  return [...dirs, ...rest].join(delimiter)
}

/**
 * Whether something is at `path`. lstat, not stat: a link that is there counts, whatever it points
 * at. One exception is taken away first: a link to an absolute path that is gone. That is a link
 * this package made to an install that has since moved (the project's own links are relative), and
 * left there it would keep the place of a working one.
 */
export async function entryExists(path: string): Promise<boolean> {
  const entry = await lstat(path).catch(() => undefined)
  if (!entry) return false
  if (!entry.isSymbolicLink()) return true
  const target = await readlink(path).catch(() => undefined)
  if (target === undefined || !isAbsolute(target) || (await stat(target).then(() => true, () => false))) return true
  return unlink(path).then(() => false, () => true)
}
