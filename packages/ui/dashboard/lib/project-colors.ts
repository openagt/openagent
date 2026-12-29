import { useMemo } from 'react'
import { projectColorOf, projectColorsOf } from '@openagt/projects/browser'
import type { ProjectColor } from '@openagt/projects'
import { useProjects } from './shell-projects.js'

// The colour a project's mark is drawn on, the same in the rail, the box's button, its menu and
// Settings: its own, or one no other project on the list has (`projectColorsOf`).

/** The colour of `project`'s mark, among the shell's projects. */
export function useProjectColor(project: { id: string; color?: ProjectColor | undefined }): ProjectColor {
  const projects = useProjects()
  const colors = useMemo(() => projectColorsOf(projects), [projects])
  return project.color ?? colors.get(project.id) ?? projectColorOf(project)
}
