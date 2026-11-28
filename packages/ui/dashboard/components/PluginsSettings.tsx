import { onComputerPlugins, onProjectPlugins, sendSwitchPlugin, type PluginRow } from '../rpc/plugins.js'
import { usePolled } from '../lib/use-async.js'
import { useAction } from '../lib/use-action.js'
import { pluginsAgain, tellPluginsSwitched } from '../lib/plugins-switched.js'
import { SettingsRowShapes, SettingsSection, ToggleRow } from './SettingsRows.js'
import { Slot } from './ui/slot.js'

// Settings › Plugins (#2394): each plugin of the distribution with its Enabled switch. One kept per
// project is switched in the project's group, one project at a time; one kept per person or per
// computer in the first group. A plugin that is off gives nothing: no page, no data, no skill and no
// step of a run. Every plugin starts off but the ones the distribution starts on.

/** The Settings entries' ids: the project's Plugins, and the first group's. */
export const PLUGINS_ENTRY = 'plugins'
export const COMPUTER_PLUGINS_ENTRY = 'computer-plugins'

/** Read again this often while the page is open: another device may switch one. */
const EVERY_MS = 10_000

/** Settings › Project › Plugins: the plugins kept per project, each switched in this project. */
export function ProjectPluginsSettings({ projectId }: { projectId: string }) {
  const read = usePolled<PluginRow[] | null>(() => onProjectPlugins(projectId), null, EVERY_MS, [projectId], undefined, pluginsAgain)
  return (
    <Slot of={read} shape={<SettingsRowShapes />}>
      {rows =>
        rows ? (
          <PluginSwitches rows={rows} projectId={projectId} none="No plugin is kept per project." />
        ) : (
          <p className="text-sm text-muted-foreground">This project&rsquo;s plugins are switched on the computer the project is on.</p>
        )
      }
    </Slot>
  )
}

/** Settings › Plugins in the first group: the plugins kept per person or per computer. */
export function ComputerPluginsSettings() {
  const read = usePolled<PluginRow[] | null>(onComputerPlugins, null, EVERY_MS, [], undefined, pluginsAgain)
  return (
    <Slot of={read} shape={<SettingsRowShapes />}>
      {rows => <PluginSwitches rows={rows ?? []} none="No plugin is kept per person or per computer." />}
    </Slot>
  )
}

/** One switch per plugin, saved at once, then every read of the plugins' state is read again (the sidebar, the Overview, the Skills count, these rows). */
function PluginSwitches({ rows, projectId, none }: { rows: PluginRow[]; projectId?: string; none: string }) {
  const { busy, error, run } = useAction()
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{none}</p>
  const pick = async (row: PluginRow, on: boolean): Promise<void> => {
    await run(() => sendSwitchPlugin(row.name, on, projectId), `Could not switch ${row.name} ${on ? 'on' : 'off'}.`)
    tellPluginsSwitched()
  }
  return (
    <SettingsSection>
      {rows.map(row => (
        <ToggleRow key={row.name} label={row.name} description={row.description} checked={row.on} disabled={busy} onChange={on => void pick(row, on)} />
      ))}
      {error && <p className="text-xs text-danger">{error}</p>}
    </SettingsSection>
  )
}
