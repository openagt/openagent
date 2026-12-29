// `@openagt/projects`: the projects of OpenAgent. The list of projects on this computer and what changes it: a
// project added (by its folder, by its repository's address, or from the folder `openagent` was typed in),
// changed and removed; making a folder a project (`install.ts`, the dashboard's ignore file) and the id it gets
// on the list; the repositories the person owns, and the ones on this computer; the disk a project's checkouts
// take (`checkouts.ts`); and a run's part (`in-run.ts`). What the dashboard shows of them is `@openagt/projects-ui`.
export { installProject, nodeInstallFs, FIRST_COMMIT_MESSAGE, type InstallResult, type InstallDeps, type InstallFs } from './install.js'
export { gitignorePath, openagentGitignore } from './openagent-gitignore.js'
export { projectId } from './project-id.js'
export { REPO_OWNERS_FILE, isRepoOwner, readRepoOwners, writeRepoOwners } from './repo-owners.js'
export { removeOwnDirectory, type KeptEntry, type OwnDirectoryRemoval } from './own-directory.js'
export { checkoutsOf, type Checkouts } from './checkouts.js'
export { repositoryHere, copiesLine, listedProjects } from './in-run.js'
export { findBeside, type BesideDeps } from './beside.js'
export { addFolder, givenFolder, type AddResult } from './add.js'
export { removeListed, type RemoveResult } from './remove.js'
export { addRepoFolder, changeProject, isFolder, REPO_FOLDERS, removeRepoFolder, type ProjectIdentity } from './list.js'
export { cloneProject, typedAddress } from './clone.js'
export { hasRepo, notAProject } from './not-a-project.js'
export { thisComputersRepos, type FoundRepo } from './repos.js'
export { isProjectColor, isProjectLogo, projectDescriptionOf, projectLabelOf, projectReposOf, PROJECTS, type ProjectRecord } from './record.js'
export { PROJECT_COLORS, PROJECT_DESCRIPTION_MAX, PROJECT_LABEL_MAX, PROJECT_LOGO_MAX, PROJECT_REPOS_MAX, projectColorOf, projectColorsOf, projectInitials, type ProjectColor } from './look.js'
export { projectLabels } from './project-labels.js'
export type { CleanupReport, ProjectCleanup, ProjectRemoval, ProjectsLifecycle } from './lifecycle.js'
export type { ProjectsFacts } from './run-facts.js'
