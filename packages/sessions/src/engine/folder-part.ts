import type { PackagePlugins } from '@openagt/plugins'
import type { SessionFolder, SessionPlugin } from '../plugin.js'

/**
 * What gives a session a checkout of its own and copies of repos (`sessions.folder`): the first module's that
 * has it, on or not, since a checkout it made is its to take back. None in an OpenAgent without one: every
 * session of a project then works in the project's own folder.
 */
export function folderPart(plugins: Pick<PackagePlugins, 'modules'>): SessionFolder | undefined {
  return (plugins.modules as readonly Partial<SessionPlugin>[]).map(module => module.sessions?.folder).find(part => part !== undefined)
}

/** {@link folderPart}, for what a session cannot do without it: refused in words for the person, `what` naming it. */
export function folderPartFor(plugins: Pick<PackagePlugins, 'modules'>, what: string): SessionFolder {
  const part = folderPart(plugins)
  if (part === undefined) throw new Error(`${what}: that takes the module git-branches, which this OpenAgent does not have.`)
  return part
}
