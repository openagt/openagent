import type { PluginRow, Plugins } from '../rpc/plugins.js'

/** A plugin that is off where a page of it was asked for. */
export interface PluginOff {
  /** Its name as a person reads it ("Queue"). */
  label: string
  /** The project to switch it on in, when the page is a project's and the plugin is kept per project: its own Plugins; else Settings › Plugins. */
  projectId?: string
}

/**
 * The plugin that is off and would add the page at the address `word`, in the project `scope` or,
 * with none, in any. A plugin that is off brings no page that could name it, so it is known by its
 * name or its label: the page of Automations is at `automations`. Undefined when no plugin that is
 * off is called that.
 */
export function pluginOffAt({ projects, computer }: Plugins, word: string, scope: string | null): PluginOff | undefined {
  const named = (row: PluginRow): boolean => row.name === word || row.label.toLowerCase() === word
  const kept = projects.find(named)
  if (!kept) {
    const own = computer.find(named)
    return own && !own.on ? { label: own.label } : undefined
  }
  const on = scope !== null && kept.differs.includes(scope) ? !kept.on : kept.on
  return on ? undefined : { label: kept.label, ...(scope !== null ? { projectId: scope } : {}) }
}
