import { createContext, useCallback, useContext } from 'react'

// How the dashboard names a project wherever it lists one or says which is picked (#2142). A
// project's name is its repository's, so `brillout/skills` and `openagt/skills` both read "skills":
// where names clash, each says its owner too (#3080), and its host where the owners clash as well.
// Where the repository tells nothing apart (two clones of one, a folder with no remote), as many of
// its parent folders as it takes (`work/shop`, `clients/shop`). A name no other project has stays as
// it is. A project the person named in Settings › Project reads as they named it, and its name is no
// clash for the others. Only how a project is shown: its address tells the clones apart its own way
// (`src/project-address.ts`).

/** A registered project as far as its label goes. */
export interface Labeled {
  id: string
  name: string
  path: string
  /** Its repository's address (`github.com/openagt/skills`); none for a project with no remote. */
  remote?: string | undefined
  /** The name the person gave it. */
  label?: string | undefined
}

/** Each project's label, by id: the name the person gave it, else its name, after its owner or its folders where another project has that name. */
export function projectLabels(projects: readonly Labeled[]): Map<string, string> {
  const byName = new Map<string, Labeled[]>()
  const unnamed = projects.filter(project => project.label === undefined)
  for (const project of unnamed) byName.set(project.name, [...(byName.get(project.name) ?? []), project])
  const labels = new Map<string, string>()
  for (const project of projects) {
    if (project.label !== undefined) {
      labels.set(project.id, project.label)
      continue
    }
    const others = byName.get(project.name)!.filter(other => other !== project)
    labels.set(project.id, others.length === 0 ? project.name : distinctEnd(project, others))
  }
  return labels
}

/** The shortest end of where `project` is that none of `others` ends with, else the whole of it. */
function distinctEnd(project: Labeled, others: readonly Labeled[]): string {
  const clashing = [project, ...others]
  const own = placeOf(project, clashing)
  const theirs = others.map(other => placeOf(other, clashing))
  for (let depth = 2; depth <= own.length; depth++) {
    const end = own.slice(-depth).join('/')
    if (theirs.every(place => place.slice(-depth).join('/') !== end)) return end
  }
  return project.path
}

/** Where a project is, in its parts: its repository's address, the name in its own letters, unless another of `clashing` is a clone of the same one; else its folder's path. */
function placeOf(project: Labeled, clashing: readonly Labeled[]): string[] {
  const { remote, name, path } = project
  const own = remote !== undefined && clashing.every(other => other === project || other.remote !== remote)
  return own ? [...remote.split('/').slice(0, -1), name] : folders(path)
}

/** A path's folders, Windows' or POSIX's. */
function folders(path: string): string[] {
  return path.split(/[\\/]/).filter(Boolean)
}

/** The labels of the registered projects, worked out once by the shell. */
export const ProjectLabelsContext = createContext<ReadonlyMap<string, string>>(new Map())

/** How to name a project: its label, or `name` for a project the shell has no label for. */
export function useProjectLabel(): (projectId: string, name: string) => string {
  const labels = useContext(ProjectLabelsContext)
  return useCallback((projectId, name) => labels.get(projectId) ?? name, [labels])
}
