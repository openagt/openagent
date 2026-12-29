// How a project's mark is drawn, and how long what a person says of a project may be. Node-free: the dashboard's page shows them.

/** The colours a project's mark is drawn on. */
export const PROJECT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#db2777', '#7c3aed', '#0891b2', '#525252'] as const

export type ProjectColor = (typeof PROJECT_COLORS)[number]

/** The colour a project's mark is drawn on: its own, or with none picked one of {@link PROJECT_COLORS}, the same for a project every time. */
export function projectColorOf(project: { id: string; color?: ProjectColor | undefined }): ProjectColor {
  if (project.color !== undefined) return project.color
  let hash = 0
  for (const char of project.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return PROJECT_COLORS[hash % PROJECT_COLORS.length]!
}

/**
 * The colour of each project's mark, by id: its own, or with none picked one of {@link PROJECT_COLORS}
 * no other project has, tried from {@link projectColorOf}'s, in the list's order, so a project added
 * last leaves the others' as they were. Past eight projects, colours come round again.
 */
export function projectColorsOf(projects: readonly { id: string; color?: ProjectColor | undefined }[]): Map<string, ProjectColor> {
  const taken = new Set(projects.flatMap(project => (project.color !== undefined ? [project.color] : [])))
  const colors = new Map<string, ProjectColor>()
  for (const project of projects) {
    if (project.color !== undefined) {
      colors.set(project.id, project.color)
      continue
    }
    const start = PROJECT_COLORS.indexOf(projectColorOf(project))
    const free = PROJECT_COLORS.map((_, at) => PROJECT_COLORS[(start + at) % PROJECT_COLORS.length]!).find(color => !taken.has(color)) ?? projectColorOf(project)
    taken.add(free)
    colors.set(project.id, free)
  }
  return colors
}

/** The letters on a project's mark with no picture: the first letters of its first two words, or its first two letters. */
export function projectInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const letters = words.length >= 2 ? `${[...words[0]!][0]}${[...words[1]!][0]}` : [...(words[0] ?? name)].slice(0, 2).join('')
  return letters.toUpperCase()
}

/** The longest name a project is given. */
export const PROJECT_LABEL_MAX = 60

/** The longest description a project is given. */
export const PROJECT_DESCRIPTION_MAX = 500

/** The longest picture a project keeps, as its `data:` address: 64 KB. */
export const PROJECT_LOGO_MAX = 64 * 1024

/** The most repos a project adds beside its own. */
export const PROJECT_REPOS_MAX = 20
