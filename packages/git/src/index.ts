// `@openagt/git`: running git, and what OpenAgent asks of any repository: its address, the one name it has on
// every computer, its remotes and default branch, git's answers kept while the files they are read from stay the
// same, what a folder has checked out, how a branch is named, and the rules that hide a file from git. The accounts
// at a git host, which a module gives, are `@openagt/git/plugin`. What a session does with branches and checkouts is
// `@openagt/git-branches`. It depends on no other package. A repository's address, read without git for
// browser-side code too, is also `@openagt/git/repository-address`.
export {
  EMPTY_TREE,
  GitTimeoutError,
  checkoutRoot,
  errorMessage,
  gitBlob,
  gitReason,
  isGitRepo,
  isGitTimeout,
  missingIdentity,
  nodeGitRunner,
  originDefaultBranch,
  type GitRunner,
} from './run.js'
export { currentBranch, isWorktreeRoot, parsePorcelain, worktreeBranch } from './checkout.js'
export { isBranchName, publishedBase, publishedBranch } from './branch-name.js'
export { excludeFromGit, repositoryCheckouts, unexcludeFromGit, unexcludeOnceGone, type ExcludeFs } from './exclude.js'
export { originUrl, projectNameOf, remoteNames, repositoryAddress, repositorySpelling } from './origin.js'
export { gitFoldersOf, keptGit, refFiles, repositoryStamp, type GitFolders } from './git-kept.js'
export { addressOfRemote, remoteHostOf, spellingOfRemote, typedRepository, type TypedRepository } from './repository-address.js'
