import { basename } from 'node:path'
import type { ProjectColor, ProjectRecord } from '@openagt/projects'
import { projectNameOf, repositoryAddress } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { listProjects } from '../distribution-app.js'
import { nodeFs } from '../node-fs.js'
import type { AgentMeta } from '@openagt/sessions'
import type { ProjectError, ProjectNote } from '../project-state.js'
import { SESSIONS_ID } from '../project-address.js'

/**
 * The multi-project read side (#392): projects the daemon serves come from the list the projects
 * module keeps (`PROJECTS`), and every read resolves a project id to that project's path before running the per-cwd reader
 * underneath. One daemon serves them all, running as many agents per project as their own
 * concurrency allows (#736), each in its own checkout.
 */

/** One project's summary for the Projects sidebar (#314). */
export interface ProjectSummary {
  /** Its id on the list (stable, URL-safe). */
  id: string
  /** Absolute repo path. */
  path: string
  /** Its repository's name (its folder's, with no remote). */
  name: string
  /** When it was added to the list, ISO. */
  addedAt: string
  /** The name the person gave it in Settings › Project, shown in place of `name`. */
  label?: string
  /** What it is, as the person wrote it in Settings › Project. */
  description?: string
  /** Its mark's colour, one of `PROJECT_COLORS`. */
  color?: ProjectColor
  /** Its mark's picture: a 96×96 PNG or WebP `data:` address. */
  logo?: string
  /** The repos added beside its own in every session of it, by their addresses (`github.com/vikejs/vike`). */
  repos?: string[]
  /** Its repository's address, origin's (`git.example.com/me/shop`), as `ProjectRef.remote` has it; none for a project with no remote. */
  remote?: string
  /**
   * ISO timestamp of the project's newest activity: its most recent session ({@link lastActivityOf}).
   * Not part of the summary itself: the dashboard's project list attaches it, as it does `errors`,
   * so finding a project by its id reads none of its runs.
   */
  lastActivityAt?: string
  /**
   * What the person has to fix in the project (#1500), as the modules on in it say — absent when
   * nothing is. Not part of the summary itself: the dashboard's project list attaches it
   * (`project-state.ts`).
   */
  errors?: ProjectError[]
  /**
   * How the project stands where nothing is wrong with it, as the modules on in it note it under
   * its name: why its data stays on this machine, say. Absent when none says anything; attached
   * like `errors`.
   */
  notes?: ProjectNote[]
}

/**
 * A projection over the registered projects, together with the projects it could actually see.
 *
 * A project whose sources cannot be read contributes no items — which is exactly what a project
 * with nothing waiting contributes. `whole` is what tells the two apart (#1623). Only a caller
 * that keeps a baseline of what it has already announced needs the distinction; the panels that
 * simply render the list read `items` and ignore it.
 */
export interface ProjectionRead<T> {
  /** What was found. Possibly only part of it, when some project could not be read. */
  items: T[]
  /** The ids of the projects every source answered for, so their share of `items` is all of it. */
  whole: string[]
}

/** Injectable readers so {@link summarizeProject} is unit-testable off disk. */
export interface SummarizeDeps {
  /** The project's name. Defaults to {@link projectNameOf}: its repository's. */
  name?: (path: string) => Promise<string>
  /** Its repository's address. Defaults to {@link repositoryAddress}: origin's. */
  remote?: (path: string) => Promise<string | undefined>
}

/**
 * Derive a {@link ProjectSummary} from a record of the list: its name (its repository's) and its
 * repository's address. Forgiving: a failed read reads as a project named by its folder with no
 * address, never a throw. It reads none of the project's runs: every call that names a project by
 * its id finds it on this list, and a switch between two sessions read every run of every project
 * six times for it.
 */
export async function summarizeProject(record: ProjectRecord, deps: SummarizeDeps = {}): Promise<ProjectSummary> {
  const summary: ProjectSummary = {
    id: record.id,
    path: record.path,
    addedAt: record.addedAt,
    name: await (deps.name ?? projectNameOf)(record.path).catch(() => basename(record.path)),
    ...(record.label !== undefined ? { label: record.label } : {}),
    ...(record.description !== undefined ? { description: record.description } : {}),
    ...(record.color !== undefined ? { color: record.color } : {}),
    ...(record.logo !== undefined ? { logo: record.logo } : {}),
    ...(record.repos !== undefined ? { repos: record.repos } : {}),
  }
  const remote = await (deps.remote ?? (path => repositoryAddress(path)))(record.path).catch(() => undefined)
  if (remote !== undefined) summary.remote = remote
  return summary
}

/**
 * When a project was last active: its newest session's last word, none for a project with no run.
 * The sessions are the history (B3): it used to be the newest of those and the latest `LOGS.md`
 * entry, a committed re-narration of the same sessions that could only ever be older.
 */
export function lastActivityOf(runs: readonly AgentMeta[]): string | undefined {
  // ISO timestamps sort chronologically.
  return runs
    .map(run => run.updatedAt || run.startedAt)
    .filter(Boolean)
    .sort()
    .at(-1)
}

/**
 * Reads the list of projects to serve the multi-project endpoints. The dashboard server
 * holds one of these; the daemon uses the default (the real list), tests pass
 * a fake so the server is exercised without touching the person's list.
 */
export interface ProjectsProvider {
  /** Every registered project, summarized, for the projects read. */
  list(): Promise<ProjectSummary[]>
  /** The absolute path for a project's id, or `undefined` when unknown. */
  resolvePath(id: string): Promise<string | undefined>
}

/** Injectable readers so {@link defaultProjectsProvider} is unit-testable off the person's list. */
export interface ProviderDeps {
  /** The list's records. Defaults to {@link listProjects}. */
  listRecords?: () => Promise<ProjectRecord[]>
  /** Whether a project's directory is on disk. Defaults to a directory stat. */
  isDirectory?: (path: string) => Promise<boolean>
  /** Defaults to {@link summarizeProject}. */
  summarize?: (record: ProjectRecord) => Promise<ProjectSummary>
}

/**
 * A {@link ProjectsProvider} backed by the list of projects on this computer (#390).
 *
 * Only projects whose directory is still on disk are served (#1140): a repo the user renamed or
 * deleted used to stay in the sidebar as a grey "not activated" entry with no files (#1142),
 * indistinguishable from a repo that merely lost its marker, and with nothing to click to make it
 * go away. The list itself is left alone — the record is skipped, not pruned — so a directory
 * that comes back (renamed back, a volume remounted) is a project again on the next read.
 */
export function defaultProjectsProvider(deps: ProviderDeps = {}): ProjectsProvider {
  const listRecords = deps.listRecords ?? (() => listProjects())
  const isDirectory = deps.isDirectory ?? nodeFs().isDirectory
  const summarize = deps.summarize ?? (record => summarizeProject(record))
  const present = async (): Promise<ProjectRecord[]> => {
    const records = await listRecords()
    const kept = await Promise.all(records.map(async record => ((await isDirectory(record.path).catch(() => false)) ? record : undefined)))
    return kept.filter((record): record is ProjectRecord => record !== undefined)
  }
  return {
    async list() {
      return Promise.all((await present()).map(summarize))
    },
    async resolvePath(id) {
      // The sessions with no project work in the sessions home, as a project's runs work in its folder.
      if (id === SESSIONS_ID) return sessionsHome()
      return (await present()).find(record => record.id === id)?.path
    },
  }
}
