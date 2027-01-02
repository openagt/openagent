// A session of OpenAgent (#3194): what turns an agent provider, run by @openagt/agent-driver, into a session
// in its own copy, on this computer, and what the scheduler and the dashboard share of it: the
// session's mark and record, its lock, its name.
export { markerCard, writeMarker, withdrawMarker, recordSession, runnerMark, type RunnerMark } from './engine/records.js'
export { projectOf, withPlugin } from './engine/session.js'
export { computerBooted, sweep } from './engine/sweep.js'
export { listenForPause, parkForRestart, pausable } from './engine/restart.js'
export { readyToRun, spawnSession, spawnResume, startSession, startResume, runArgs, resumeArgs, driverFor, type SpawnedSession, type SpawnedResume } from './engine/runner.js'
export { readRunLine } from './engine/run-line.js'
export { acquireSessionLock, lockHolder, releaseSessionLock, sessionsAlive, waitingPath } from './engine/session-lock.js'
/** The session that started a process of this computer. */
export { sessionOfProcess } from './leftovers.js'
export { gitHostEnv } from './engine/git-host.js'
export { INBOX_FILE } from './engine/live-card.js'
export { handWhileWorking, type LocalSessions } from './engine/host.js'
/** Opens this computer's sessions, for the one process that starts, steers and reads them: whoever opens them hands them on. */
export { localHost as openSessions } from './engine/host.js'
export { projectSessions, sessionsOf } from './engine/sessions-of.js'
export { NAME_FILE_ENV, givenName } from './engine/title.js'
export { addedLine, BACKGROUND_WAITS } from './engine/agent-provider-session.js'
export { Told } from './engine/told.js'
export { actedSince } from './engine/diary-end.js'
// A session's record: its card and its diary, what the two files hold, and who did what to the session.
export { ELSEWHERE_DIR, SESSIONS_DIR, agentLines, isSessionId, newestFirst, parseSessionCard, publicCard, sessionIdFrom, startOfId, type AnyDiaryLine, type ListedSession, type SessionCard, type SessionPatch } from './record.js'
// The sessions' records in a project's data, how they are read and written.
export { sessionIdsOf, sessionEntries, findEntry, readCard, readSessionDiary, type RecordsReader, type SessionEntry } from './records.js'
export { listSessions, listCopiedSessions, findCopiedSession, copyHome, findSession, sessionFiles, readDiary, writeSession, patchSession, deleteSession, type RecordDeps } from './record-store.js'
export { workingCard, wholeDiary, workedIn } from './reads/session-reads.js'
export type { SessionEvent } from './log/session-event.js'
export type { LogWindow } from './log/log-window.js'
// The agent providers of the distribution (#2394): the one a session is on, and the accounts each has.
export { agentProvider, agentProviders } from './agents.js'
export { defaultsFor } from './profile-agent.js'
export { startsOn } from './starts-on.js'
// Their accounts: the lists, the order sessions take them in, their limits, and how full one is.
export { accountsFor, accountsPath, freesIn, isLimited, preferredFirst, readAccounts } from './accounts/accounts.js'
export { readAccountUsage } from './accounts/usage.js'
// What a session is started with, and what is known of it.
export type { SessionOptions } from './session-options.js'
export { installedPicksOf, isSkillName, type SkillsOptions } from './skills-options.js'
export { isPublish, type GitHostFacts, type GitHostOptions, type Publish } from './on-git-host.js'
export { requestsOfSessions, requestsReadBy, type SessionPullRequest } from './requests.js'
export type { CopyPullRequest, OwnedRequest, PullRequest, PullRequestCheck, PullRequestCheckState, PullRequestRead, PullRequestState, SessionWithRequests } from './pull-request.js'
export type { SessionQuestion, SessionStatus, SessionSummary, SessionsWanted } from './session-summary.js'
export { metaOf, type SessionMeta, type SessionMetaStatus } from './rows/row.js'
export { sessionName } from './session-name.js'
// The agent profiles.
export { DEFAULT_PROFILE, isProfileId, isProfileName, profileIdOf, profileOf, profilesIn, type Profile, type ProfileOptions } from './profiles.js'
export { defaultLogin, isPublishChoice, PROFILES } from './profiles-setting.js'
