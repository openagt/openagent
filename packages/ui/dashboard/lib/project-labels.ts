import { createContext, useCallback, useContext } from 'react'

// How the dashboard names a project wherever it lists one or says which is picked (#2142):
// `projectLabels` of `@openagt/projects` says the rule, which what an agent is told follows too.

/** The labels of the registered projects, worked out once by the shell. */
export const ProjectLabelsContext = createContext<ReadonlyMap<string, string>>(new Map())

/** How to name a project: its label, or `name` for a project the shell has no label for. */
export function useProjectLabel(): (projectId: string, name: string) => string {
  const labels = useContext(ProjectLabelsContext)
  return useCallback((projectId, name) => labels.get(projectId) ?? name, [labels])
}
