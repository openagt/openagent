// `@openagt/projects`: the projects of OpenAgent. What changes the list of projects on this computer (the list
// itself, `PROJECTS`, is in `@openagt/plugins`, where any package reads it): a project added (by its folder, by its
// repository's address, or from the folder `openagent` was typed in), changed and removed; making a folder a project
// (`install.ts`, the dashboard's ignore file); the repositories the person owns, and the ones on this computer; and
// a session's part (`in-run.ts`). What the dashboard shows of them
// is `@openagt/projects-ui`.
export { installProject, nodeInstallFs, FIRST_COMMIT_MESSAGE, type InstallResult, type InstallDeps, type InstallFs } from './install.js'
export { gitignorePath, openagentGitignore } from './openagent-gitignore.js'
export { repositoryHere, listedProjects } from './in-run.js'
export { findBeside, type BesideDeps } from './beside.js'
export { addFolder, givenFolder, type AddResult } from './add.js'
export { removeListed, type RemoveResult } from './remove.js'
export { addRepoFolder, changeProject, isFolder, REPO_FOLDERS, removeRepoFolder, type ProjectIdentity } from './list.js'
export { cloneProject, typedAddress } from './clone.js'
export { hasRepo, notAProject } from './not-a-project.js'
export { thisComputersRepos, type FoundRepo } from './repos.js'
