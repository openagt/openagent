// A session of OpenAgent (#3194): what turns a coding agent, run by @openagt/agent-driver, into a session
// in its own checkout, with this computer as its host, and what the
// scheduler, the hosts beside this computer and the dashboard share of it: the session's mark and record,
// its lock, its name.
export { markerCard, writeMarker, withdrawMarker, recordRun, runnerMark, isPublish, PUBLISH_LEVELS, type Publish, type RunnerMark } from './engine/records.js'
export { runIdFrom, projectOf, withPlugin } from './engine/run.js'
export { machineBooted, sweep, type SweepDeps, type SweepResult } from './engine/sweep.js'
export { listenForPause, parkForRestart, pausable } from './engine/restart.js'
export { pausedFor } from './engine/paused-for.js'
export { readyToRun, spawnRun, spawnResume, startRun, startResume, runArgs, resumeArgs, driverFor, type SpawnedRun, type SpawnedResume } from './engine/runner.js'
export { readRunLine } from './engine/run-line.js'
export { acquireRunLock, lockHolder, releaseRunLock, runLockPath, runStderrPath, waitingPath } from './engine/run-lock.js'
export { gitHostEnv } from './engine/git-host.js'
export { INBOX_FILE } from './engine/live-card.js'
export { listSessions, localHost, handWhileWorking, type LocalHostDeps } from './engine/host.js'
export { ReadyNaming, type ReadyNamingDeps } from './engine/ready-naming.js'
export { forgetStartedNames, nameStarted, withStartedNames } from './engine/started-names.js'
export { NAME_FILE_ENV, givenName, nameHandOver } from './engine/title.js'
export { addedLine, BACKGROUND_WAITS } from './engine/session.js'
export { Told } from './engine/told.js'
export { actedSince } from './engine/diary-end.js'
export { handedDownSettings } from './engine/profile.js'
// The environment a session is started with: a module's tool in the session names it, its profile and its picks by it.
export { AGENT_ID_ENV, INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV, isSkillName } from './engine/names.js'
// The sessions' records in a project's data, how they are read and written.
export { runIdsOf, runEntries, findEntry, readCard, readRunDiary, type RecordsReader, type RunEntry } from './records.js'
export { listRuns, listCopiedRuns, findCopiedRun, copyHome, keptRuns, findRun, runFiles, readDiary, writeRun, patchRun, deleteRun, runsPath, recordFunnel, resolveRecordDeps, type RecordDeps, type RecordFiles, type RecordFunnel } from './record-store.js'
export { standing, workingCard, wholeDiary, runEvents, workedIn } from './reads/run-reads.js'
export { eventsOf } from './reads/run-events.js'
// The coding agents of the distribution (`run.agent`, #2394): the one a session is on, and the accounts each has.
export { codingAgent, codingAgents, agentNames, UnknownAgent } from './agents.js'
export { defaultsFor } from './profile-agent.js'
export { startsOn } from './in-force.js'
// Their accounts: the lists, the order sessions take them in, and their limits.
export { accountsFor, accountsPath, freesIn, isLimited, preferredFirst, readAccounts } from './accounts/accounts.js'
export { removeAdded } from './accounts/login.js'
export { loginWiring, type LoginWiring } from './accounts/wiring.js'
