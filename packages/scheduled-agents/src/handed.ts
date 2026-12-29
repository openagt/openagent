import { createPlugins, loadHandedDown, type PackagePlugins, type Settings } from '@openagt/plugins'

/**
 * What OpenAgent hands the scheduler: its plugins and its settings, as it hands them to a function of its dashboard
 * (`AppContext`, `RpcHost`). A command run by hand outside OpenAgent has no plugin and no settings.
 */
export interface Handed {
  readonly plugins: PackagePlugins
  readonly settings?: Settings | undefined
}

/** What the OpenAgent that started this process handed down to it: read as a command starts, and given to all it calls. */
export async function handedHere(): Promise<Handed> {
  const plugins = await loadHandedDown()
  return { plugins: plugins ?? createPlugins([]), settings: plugins?.settings }
}
