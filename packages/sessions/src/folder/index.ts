// `@openagt/sessions/folder`: where a session keeps what is its own on this computer, and what its options and its
// facts say of its git work, for the command lines and modules that ask it with nothing else of sessions loaded.
export { SESSION_ID_ENV } from './session-id.js'
export { AGENT_BRANCH_PREFIX, agentBranchName, sessionIdFromFolder, BRANCHES_DIR, isAgentBranch, isSafeSessionId, SCRATCH_DIR } from './names.js'
export { projectRoot, worktreeDirEntries, worktreePath, type DirReader, type WorktreeDirEntry } from './own-folder.js'
export { listSessionFolders, sessionsRootOf, SESSION_FOLDER_STAYS, sessionFolder } from './session-folders.js'
export { diskKiB, dropLeftScratches, dropScratch, leftScratches, openScratch, readScratch, scratchFolder, scratchInUse, SCRATCH_GOES, SCRATCH_LISTED, type DiskUse, type Scratch, type ScratchDrop, type ScratchUse } from './scratch.js'
export { changedInFolder, dropInFolder, isInFolder, leaveFolder, openInFolder, workingInFolder } from './in-folder.js'
export { checkoutsOf, type Checkouts } from './checkouts-size.js'
export { worksInFolder, type GitBranchesFacts, type GitBranchesOptions, type SessionProject, type SessionRepo, type WorksIn } from './branches-options.js'
