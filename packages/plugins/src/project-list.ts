import { addressOfRemote } from '@openagt/git'
import { defineSetting } from './settings.js'
import { PROJECT_COLORS, PROJECT_DESCRIPTION_MAX, PROJECT_LABEL_MAX, PROJECT_LOGO_MAX, PROJECT_REPOS_MAX, type ProjectColor } from './project-look.js'

/** One project on this computer's list, as {@link PROJECTS} keeps it. */
export interface ProjectRecord {
  /** Stable, URL-safe, made from its folder's path: what every address and read names it by. */
  id: string
  /** Its folder: an absolute path. */
  path: string
  /** When it was added, ISO. */
  addedAt: string
  /** What the person calls it, in place of its repository's name: one line, trimmed, at most {@link PROJECT_LABEL_MAX} characters. */
  label?: string
  /** What the project is, in the person's words (the Overview's Projects card): trimmed, at most {@link PROJECT_DESCRIPTION_MAX} characters, its lines kept. */
  description?: string
  /** Its mark's colour, one of {@link PROJECT_COLORS}; none: the dashboard's own pick for it. */
  color?: ProjectColor
  /** Its mark's picture, over the colour: a PNG or WebP `data:` address of at most {@link PROJECT_LOGO_MAX} characters (the browser makes it 96×96). */
  logo?: string
  /**
   * The repos added beside the project's own in every session of it (Rom: "1 project can have
   * multiple repos"), by their addresses as `ProjectRef.remote` has one (`github.com/vikejs/vike`):
   * at most {@link PROJECT_REPOS_MAX}, each once, never the project's own. The agent starts in the
   * project's folder; each of these is a copy in the session's folder, as a repo ticked in the launcher is.
   */
  repos?: string[]
}

/** A project's name as the person gave it, trimmed: one line of at most {@link PROJECT_LABEL_MAX} characters; undefined for anything else, an empty one too. */
export function projectLabelOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const label = value.trim()
  return label.length > 0 && label.length <= PROJECT_LABEL_MAX && !/[\u0000-\u001f\u007f]/.test(label) ? label : undefined
}

/** What a project is, as the person wrote it, trimmed: at most {@link PROJECT_DESCRIPTION_MAX} characters, its lines kept and no other control character; undefined for anything else, an empty one too. */
export function projectDescriptionOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const description = value.replace(/\r\n?/g, '\n').trim()
  return description.length > 0 && description.length <= PROJECT_DESCRIPTION_MAX && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(description) ? description : undefined
}

/** Whether `value` is one of {@link PROJECT_COLORS}. */
export function isProjectColor(value: unknown): value is ProjectColor {
  return typeof value === 'string' && (PROJECT_COLORS as readonly string[]).includes(value)
}

/** Whether `value` is a picture a project keeps: a base64 PNG or WebP `data:` address, at most {@link PROJECT_LOGO_MAX} characters. */
export function isProjectLogo(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PROJECT_LOGO_MAX && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
}

/**
 * The repos a project adds beside its own, as a list keeps them: each a repository's address as
 * `ProjectRef.remote` has one (`github.com/vikejs/vike`, lower case), once, at most {@link PROJECT_REPOS_MAX};
 * what is no address is left out.
 */
export function projectReposOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const addresses = value.flatMap(one => (typeof one === 'string' && one === addressOfRemote(`https://${one}`) ? [one] : []))
  return [...new Set(addresses)].slice(0, PROJECT_REPOS_MAX)
}

/** The most projects a list keeps, so a hand-edited file cannot bloat. */
const MOST_PROJECTS = 500

/**
 * projects' (#2394): the projects on this computer's list, in the order they were added. The shell
 * reads it for its sidebar and its routes, and to find a project's folder by its id; the projects
 * module alone writes it. A record that is not one is left out, and of two with one folder the
 * first stays.
 */
export const PROJECTS = defineSetting<ProjectRecord[]>({
  key: 'projects.list',
  scope: 'computer',
  default: [],
  parse: value => {
    if (!Array.isArray(value)) return undefined
    const seen = new Set<string>()
    return value
      .flatMap((item): ProjectRecord[] => {
        if (!isMap(item)) return []
        const { id, path, addedAt, label, description, color, logo, repos } = item
        if (typeof id !== 'string' || !id || typeof path !== 'string' || !path.startsWith('/') || typeof addedAt !== 'string' || seen.has(path)) return []
        seen.add(path)
        const named = projectLabelOf(label)
        const described = projectDescriptionOf(description)
        const added = projectReposOf(repos)
        return [
          {
            id,
            path,
            addedAt,
            ...(named !== undefined ? { label: named } : {}),
            ...(described !== undefined ? { description: described } : {}),
            ...(isProjectColor(color) ? { color } : {}),
            ...(isProjectLogo(logo) ? { logo } : {}),
            ...(added.length > 0 ? { repos: added } : {}),
          },
        ]
      })
      .slice(0, MOST_PROJECTS)
  },
})

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
