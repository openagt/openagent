// Runs a coding agent in a folder: starts it, sends it prompts, steers, stops and resumes it, and keeps
// the log of what it did. It depends on no other package, and knows nothing of projects, branches, skills, settings or the person's
// accounts: whoever starts an agent hands it what it works with (`DriverStartOptions`), and what picks
// the account of each turn (`AccountRotation`). The agents themselves are
// @openagt/agent-driver-<name>, each a `Driver` built with what is here.

// What a driver is, and what it says of its agent: a turn, its events, its log, its question, its models, its accounts.
export * from './agent.js'
export * from './calls.js'
export * from './told-part.js'
export * from './by.js'
export * from './answers.js'

// What an adapter package builds its driver with: the session with the agent's CLI, its event stream,
// the framing and stop signals, and reading a file back.
export { runCliSession, readInbox, AgentExitError, type AgentCliParser, type CliIo, type RunCliSessionOptions, type SteeredMessage, type SpawnLike, type SpawnedProcess } from './cli-session.js'
export { makeEmit, promptExtras, promptSent, startEvent, type PromptExtras, combineFraming, combineSignals, readWorkspaceFile, oneLine, cutOutput, callArgument, lineCount, patchSize, hunkLines, OUTPUT_MAX, inFolder } from './session-support.js'
export { checkCliReady, probeCli, type CliProbe, type CliSpec, type DriverReadyOptions } from './ready.js'
export { readyPrompt } from './ready-prompt.js'
export { ConversationGoneError, continuingTurn } from './gone.js'
export { toolQuestion, toolQuestions } from './question.js'
export { isPidAlive } from './child-registry.js'
// What an agent's program says it loaded, and the skills' text kept for the page.
export { conversationLines, loadedEvents, withInstructions, type Loaded, type LoadedServer } from './loaded.js'
export { readSkillFile } from './skill-files.js'
// The inbox: what reaches an agent while it works.
export { appendInbox, takeInbox, promptOf, promptLines, steeredMessage, finishTurn, attachments, attachmentsOf } from './inbox.js'
// The log of a session: its card and its diary, how they read and are written.
export { attachLog, logCardFile, logDiaryFile, logLiveFile, agentEnv, DIARY_ENV } from './session-log.js'
export { RUNS_DIR, COPIES_DIR, ANONYMOUS_DIR, isRunId, runCardFile, runDiaryFile, runIdOfFile, startOfId, personDir, parseRunCard, formatRunCard, parseDiary, formatDiary, isDiaryLine, agentLines, newestFirst, publicCard, type RunCard, type ListedRun, type RunPatch, type RunStatus, type DiaryLine, type AnyDiaryLine, isCommitId } from './record.js'
// The images a person's messages go with, kept on this computer only.
export { imagesDir, isImageName, isAgentImage, imageFile, imageMediaType, readImage, hasImage, keepImage, keepAnyImage, type ImageMediaType, refusedImages } from './images.js'
// And the files, of any other kind.
export { filesDir, isFileName, fileNameOf, keptFilePath, hasFile, keepFile, refusedFiles, filesPart } from './files.js'
export { configFile, writePrivate } from './private-files.js'
// A turn on one account: which account takes it is picked by whoever starts the agent (`AccountRotation`).
export { accountTurn } from './account-turn.js'
export { parseResetsAt } from './usage/quota-boundary.js'
// A driver with no agent behind it, for tests and the demo.
export { FakeDriver, FakeDriverSession, type FakeTurn, type FakeDriverOptions } from './fake.js'
