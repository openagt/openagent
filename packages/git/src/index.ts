// `@openagt/git`: what OpenAgent reads of a git repository, beside what the run of a session does with it
// (`@openagt/git-branches`): its address, the one name it has on every computer, its remotes, and git's
// answers kept while the files they are read from stay the same. It depends on no other package. A
// repository's address, read without git for browser-side code too, is also `@openagt/git/repository-address`.
export { originUrl, projectNameOf, readGit, remoteNames, repositoryAddress, repositorySpelling, type GitRunner } from './origin.js'
export { gitFoldersOf, keptGit, refFiles, repositoryStamp, type GitFolders } from './git-kept.js'
export { addressOfRemote, remoteHostOf, spellingOfRemote, typedRepository, type TypedRepository } from './repository-address.js'
