// Runs a coding agent in a folder: starts it, sends it prompts, steers, stops and resumes it, and keeps
// the log of what it did. It knows nothing of projects, branches, skills or settings: whoever starts an
// agent hands it what it works with (`DriverStartOptions`). The agents themselves are
// @openagt/agent-driver-<name>, each a `Driver` built with what is here.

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
export { appendInbox, takeInbox, promptOf, promptLines, steeredMessage, finishTurn, givenAgent, type AgentPick, attachments, attachmentsOf, givenAccount, givenContext, givenRepos, pickedFrom } from './inbox.js'
// The log of a session: its card and its diary, how they read and are written.
export { attachLog, logCardFile, logDiaryFile, logLiveFile, agentEnv, DIARY_ENV } from './session-log.js'
export { RUNS_DIR, COPIES_DIR, ANONYMOUS_DIR, isRunId, runCardFile, runDiaryFile, runIdOfFile, startOfId, personDir, parseRunCard, formatRunCard, parseDiary, formatDiary, isDiaryLine, agentLines, newestFirst, publicCard, type RunCard, type ListedRun, type RunPatch, type RunStatus, type DiaryLine, type AnyDiaryLine, isCommitId } from './record.js'
export { fromDiaryLine, eventsOf } from './reads/run-events.js'
// The images a person's messages go with, kept on this computer only.
export { imagesDir, isImageName, isAgentImage, imageFile, imageMediaType, readImage, hasImage, keepImage, keepAnyImage, type ImageMediaType, refusedImages } from './images.js'
// And the files, of any other kind.
export { filesDir, isFileName, fileNameOf, keptFilePath, hasFile, keepFile, refusedFiles, filesPart } from './files.js'
export { configFile, writePrivate } from './private-files.js'
// The models a coding agent offers, as its adapter asks it once per account.
export { keptModels, modelsOnAccounts, modelsAccountOf, firstAccountOf, modelsOf, type AgentModels, type ModelsAccount, type KeptModels, type ModelsRead } from './models.js'
// The coding agents' accounts and their rotation (#2394): the lists, the order sessions take them in,
// the limits, and the next free one taking over a turn at a usage limit.
export { accountsPath, accountsFor, preferredFirst, hasAddedAccount, readAccounts, changeAccounts, addAccount, removeAccount, renameAccount, isLimited, usableAccounts, pickAccount, markLimited, noteWindows, freesIn, OWN_NAME, markFree, nameRefused, replaceLogin, shareAccount, shownAccounts, type ShownAccount, withLogin } from './accounts/accounts.js'
export { readingHasRoom } from './accounts/recheck.js'
export { accountRotation, UsageLimitError, type AccountsOption } from './accounts/rotation.js'
export { accountTurn } from './accounts/turn.js'
export { parseResetsAt } from './usage/quota-boundary.js'
// A driver with no agent behind it, for tests and the demo.
export { FakeDriver, FakeDriverSession, type FakeTurn, type FakeDriverOptions } from './fake.js'
