import type { ProjectRef } from './project-ref.js'

/**
 * How the module that keeps the list of projects tells every module that it changed, through the
 * app: the others start their work in a project added, and clean up after one removed (their
 * `lifecycle` in `@openagt/ui/plugin`).
 */
export interface ProjectsLifecycle {
  /** `project` was added to the list: the modules on in it are told (`projectAdded`), and of each plugin on in it (`pluginSwitchedOn`). */
  added(project: ProjectRef): Promise<void>
  /** Why `project` may not be removed from the list now, in words, as the first module that refuses says it (`removalRefused`): an agent is at work in it; nothing when it may. */
  refusal(project: ProjectRef): Promise<string | undefined>
  /** `project` was removed from the list: every module is told, each cleaning up its own data (`projectRemoved`), and what they removed and kept is answered. */
  removed(project: ProjectRef, removal: ProjectRemoval): Promise<CleanupReport>
}

/** How a project is removed: off the list alone, or with what OpenAgent left in its folder (`files`), a person's box in the Remove dialog. */
export interface ProjectRemoval {
  files: boolean
}

/** What one module removed of what it left in a removed project's folder, and what it left there, each with why, by its path from the project's root. */
export interface ProjectCleanup {
  removed: string[]
  kept: { path: string; reason: string }[]
}

/** What every module removed and kept, and, in words, what could not be cleaned up: one line for each module that refused or failed. */
export interface CleanupReport extends ProjectCleanup {
  failed: string[]
}

/** A project, and whether it was added to the list just now. */
export interface GivenFolder {
  project: ProjectRef
  added: boolean
}
