import type { ReactNode } from 'react'
import { CodeWords } from './Logins.js'
import type { ProjectSummary } from '../../src/index.js'
import { PLUGINS_SETTINGS } from '../module/places.js'
import { onPlugins, onProjectPlugins, sendSwitchPlugin, type PluginRow, type Plugins, type ProjectPluginRow } from '../rpc/plugins.js'
import { usePolled } from '../lib/use-async.js'
import { useAction } from '../lib/use-action.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { pluginsAgain, tellPluginsSwitched } from '../lib/plugins-switched.js'
import { cn } from '../lib/utils.js'
import { inPlace } from '../lib/in-place.js'
import { useSettingsHref } from '../lib/host-services.js'
import { ProjectMark } from './ProjectMark.js'
import { NOTE_PRESS, SettingsRowShapes, ToggleRow } from './SettingsRows.js'
import type { SaveOutcome } from './ui/saved.js'
import { Slot } from './ui/slot.js'

// Settings › Plugins (#2394): each plugin of the distribution with its Enabled switch. One kept per
// project is switched once for every project, and for the sessions with no project (Rom's ask,
// 11-28); a project can differ, in its own Plugins tab, and says so there, with the press that has
// it follow again. One kept per person or per computer has the one switch. A plugin that is off
// gives nothing: no page, no data, no skill and no step of a session. Every plugin starts off but the
// ones the distribution starts on.

/** Read again this often while the page is open: another device may switch one. */
const EVERY_MS = 10_000

/** Settings › Plugins: every plugin, one switch each; a row says which projects differ, each a press to its Plugins. */
export function PluginsSettings({ projects, onProject }: { projects: readonly ProjectSummary[]; /** Show a project's own Plugins. */ onProject: (projectId: string) => void }) {
  const read = usePolled<Plugins | null>(onPlugins, null, EVERY_MS, [], undefined, pluginsAgain)
  const label = useProjectLabel()
  const settingsHref = useSettingsHref()
  return (
    <Slot of={read} shape={<SettingsRowShapes />}>
      {plugins => {
        const { projects: perProject, computer } = plugins ?? { projects: [], computer: [] }
        if (perProject.length === 0 && computer.length === 0) return <p className="text-sm text-muted-foreground">No plugin is installed.</p>
        return (
          <div className="space-y-10">
            {perProject.length > 0 && (
              <PluginGroup title="In every project" about="Also applies to sessions without a project. Each project can override this in its own Plugins tab." rows={perProject}>
                {row => {
                  const differs = projects.filter(project => row.differs.includes(project.id))
                  if (differs.length === 0) return undefined
                  return differs.map(project => {
                    const name = label(project.id, project.name)
                    return (
                      <span key={project.id} className="inline-flex items-center gap-1.5">
                        <ProjectMark project={{ ...project, name }} />
                        {row.on ? 'off' : 'on'} in
                        <a href={settingsHref(PLUGINS_SETTINGS, project.id)} className={NOTE_PRESS} onClick={inPlace(() => onProject(project.id))}>
                          {name}
                        </a>
                      </span>
                    )
                  })
                }}
              </PluginGroup>
            )}
            {computer.length > 0 && <PluginGroup title="For you and this computer" rows={computer} />}
          </div>
        )
      }}
    </Slot>
  )
}

/** A project's Plugins: the ones kept per project, as it has them. */
export function ProjectPluginsSettings({ projectId, name }: { projectId: string; name: string }) {
  const read = usePolled<ProjectPluginRow[] | null>(() => onProjectPlugins(projectId), null, EVERY_MS, [projectId], undefined, pluginsAgain)
  return (
    <Slot of={read} shape={<SettingsRowShapes />}>
      {rows =>
        rows ? (
          <PluginGroup title={`Plugins in ${name}`} about="Each one follows Settings › Plugins until you switch it here." rows={rows} projectId={projectId} />
        ) : (
          <p className="text-sm text-muted-foreground">This project is not on this computer, so its plugins cannot be switched here.</p>
        )
      }
    </Slot>
  )
}

/**
 * Plugins under a name, a switch each, saved at once, in the project `projectId` when it is one's;
 * then every read of the plugins' state is read again (the sidebar, the Overview, the Skills count,
 * these rows). A project's row says where it differs from every project's (`everywhere`); `children`
 * says what else is to be said of a row, under it.
 */
function PluginGroup<Row extends PluginRow & { everywhere?: boolean }>({ title, about, rows, projectId, children }: { title: string; about?: string; rows: readonly Row[]; projectId?: string; children?: (row: Row) => ReactNode }) {
  const { busy, error, run } = useAction()
  const pick = async (row: Row, on: boolean): Promise<SaveOutcome> => {
    const outcome = await run(() => sendSwitchPlugin(row.name, on, projectId), `Could not switch ${row.label} ${on ? 'on' : 'off'}.`)
    tellPluginsSwitched()
    return outcome
  }
  return (
    <section aria-label={title}>
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      {about !== undefined && <p className="mt-0.5 text-xs text-faint-foreground">{about}</p>}
      <div className={cn('flex flex-col gap-6', about === undefined ? 'mt-4' : 'mt-5')}>
        {rows.map(row => {
          const note = children?.(row)
          return <ToggleRow key={row.name} label={row.label} description={row.about} {...(note !== undefined ? { note } : {})} checked={row.on} {...(row.everywhere !== undefined ? { everywhere: row.everywhere } : {})} disabled={busy} onChange={on => pick(row, on)} />
        })}
        {error && <p role="alert" className="text-xs text-danger"><CodeWords text={error} /></p>}
      </div>
    </section>
  )
}
