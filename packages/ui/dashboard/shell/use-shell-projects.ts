import { useMemo, useReducer } from 'react'
import { projectLabels } from '@openagt/projects/browser'
import type { ProjectSummary } from '../../src/index.js'
import { onProjects } from '../rpc/projects.js'
import { usePolled } from '../lib/use-async.js'
import { useModules } from '../lib/use-modules.js'

/** Stable initial for the projects load, so it does not churn on every render. */
const EMPTY_PROJECTS: ProjectSummary[] = []

/** The registered projects and the modules they and this computer have, as the shell reads them for every page. */
export type ShellProjects = ReturnType<typeof useShellProjects>

export function useShellProjects() {
  // The registered projects, for the browser-tab title (#695/U3) — the selected project's name
  // plus the needs-you count drive `document.title` so a backgrounded tab tells you which project
  // needs attention — and for the sidebar's project select. Polled rather than read once (#1500):
  // each project carries what the daemon currently finds wrong with it, a state that appears and
  // clears on the daemon's own minute cadence, so the sidebar dot and the project's banner have to
  // follow it. Slow, and reloadable so a project a module added or removed reflects at once
  // (`reloadProjects` bumps the key).
  const [projectsKey, reloadProjects] = useReducer((key: number) => key + 1, 0)
  // Kept for the next visit too: the Overview's cards are drawn for the projects before they are read again.
  const { value: projects, state: projectsState } = usePolled<ProjectSummary[]>(onProjects, EMPTY_PROJECTS, 30_000, [projectsKey], { remember: 'projects', stored: true })
  // Read again when a project is added or removed: which project has which module changes then.
  const modules = useModules(projectsKey)
  // How each project is named where it is listed: two repositories called `skills` say whose each is.
  const labels = useMemo(() => projectLabels(projects), [projects])
  return { projects, projectsState, modules, labels, reloadProjects }
}
