// A session of OpenAgent (#3194): what turns a coding agent, run by @openagt/agent-driver, into a session
// in its own checkout, on this computer, and what the scheduler and the dashboard share of it: the
// session's mark and record, its lock, its name.
export { markerCard, writeMarker, withdrawMarker, recordRun, runnerMark, type RunnerMark } from './engine/records.js'
export { projectOf, withPlugin } from './engine/run.js'
export { machineBooted, sweep } from './engine/sweep.js'
export { listenForPause, parkForRestart, pausable } from './engine/restart.js'
export { readyToRun, spawnRun, spawnResume, startRun, startResume, runArgs, resumeArgs, driverFor, type SpawnedRun, type SpawnedResume } from './engine/runner.js'
export { readRunLine } from './engine/run-line.js'
export { acquireRunLock, lockHolder, releaseRunLock, runsAlive, waitingPath } from './engine/run-lock.js'
/** The run that started a process of this computer. */
export { runOfProcess } from './leftovers.js'
export { gitHostEnv } from './engine/git-host.js'
export { INBOX_FILE } from './engine/live-card.js'
export { handWhileWorking, type LocalSessions } from './engine/host.js'
/** Opens this computer's sessions, for the one process that starts, steers and reads them: whoever opens them hands them on. */
export { localHost as openSessions } from './engine/host.js'
export { projectSessions, sessionsOf } from './engine/sessions-of.js'
export { NAME_FILE_ENV, givenName } from './engine/title.js'
export { addedLine, BACKGROUND_WAITS } from './engine/session.js'
export { Told } from './engine/told.js'
export { actedSince } from './engine/diary-end.js'
// A session's record: its card and its diary, what the two files hold, and who did what to the session.
export { COPIES_DIR, RUNS_DIR, agentLines, isRunId, newestFirst, parseRunCard, publicCard, runIdFrom, startOfId, type AnyDiaryLine, type ListedRun, type RunCard, type RunPatch } from './record.js'
// The sessions' records in a project's data, how they are read and written.
export { runIdsOf, runEntries, findEntry, readCard, readRunDiary, type RecordsReader, type RunEntry } from './records.js'
export { listRuns, listCopiedRuns, findCopiedRun, copyHome, findRun, runFiles, readDiary, writeRun, patchRun, deleteRun, type RecordDeps } from './record-store.js'
export { workingCard, wholeDiary, workedIn } from './reads/run-reads.js'
export type { RunEvent } from './log/run-event.js'
export type { LogWindow } from './log/log-window.js'
// The coding agents of the distribution (#2394): the one a session is on, and the accounts each has.
export { codingAgent, codingAgents, UnknownAgent } from './agents.js'
export { defaultsFor, renameInProfiles } from './profile-agent.js'
export { startsOn } from './starts-on.js'
// Their accounts (#2930): where each coding agent's are kept, the ones sessions take (the agent's own login, and the
// others a plugin gives beside it, `SessionAccounts`), their limits, how full each is, and the own login's logout.
export { accountsPath, changeAccounts, freesIn, isLimited, markFree, markLimited, nameRefused, noteWindows, OWN_NAME, preferredFirst, readAccounts, readingHasRoom, shownAccounts, type ShownAccount } from './accounts/accounts.js'
export { accountsOf, sessionAccounts } from './accounts/given.js'
export { readAccountUsage, readUsage } from './accounts/usage.js'
export { listed, listing, type ListedAccount, type Listing } from './accounts/reads.js'
export { logOut } from './accounts/logout.js'
export { agentLogins, loginWiring, type LoginWiring } from './accounts/wiring.js'
export { switchedAccountPrompt, switchedNotice } from './log/go-on.js'
// What a session is started with, and what is known of it.
export type { RunOptions } from './run-options.js'
export { installedPicksOf, isSkillName, type SkillsOptions } from './skills-options.js'
export { isPublish, type GitHostFacts, type GitHostOptions, type Publish } from './on-git-host.js'
export { requestsOfSessions, requestsReadBy, type SessionPullRequest } from './requests.js'
export type { CopyPullRequest, OwnedRequest, PullRequest, PullRequestCheck, PullRequestCheckState, PullRequestRead, PullRequestState, SessionWithRequests } from './pull-request.js'
export type { RunQuestion, RunStatus, RunSummary, RunsWanted } from './run-summary.js'
export { metaOf, type AgentMeta, type AgentStatus } from './rows/row.js'
export { runName } from './run-name.js'
// The agent profiles.
export { DEFAULT_PROFILE, isProfileId, isProfileName, profileIdOf, profileOf, profilesIn, type Profile, type ProfileOptions } from './profiles.js'
export { defaultLogin, isPublishChoice, PROFILES } from './profiles-setting.js'
