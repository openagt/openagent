// `@openagt/hooks`: every contract a module plugs into OpenAgent through, and the loader that
// calls them. A module's Node part default-exports `defineModule({ name, hooks })` from its
// package's `./module` entry; a distribution lists the modules, and `loadDistribution` loads them.
// Its UI part's hooks, the places of the shell they fill, are `@openagt/hooks/ui` (`./ui.ts`), and
// its server part's functions, which the UI part calls, `@openagt/hooks/rpc` (`./rpc.ts`). The
// conventions every module's command keeps are `@openagt/hooks/command` (`./command.ts`), and a
// repository's address, read without git for browser-side code too, `@openagt/hooks/repository-address`.
export { RunOrder, StoreOrder } from './order.js'
export {
  PERSONAL_PARTS,
  isTransientQuotaReason,
  type AccountReading,
  type AccountRotation,
  type AccountTurn,
  type AgentAccount,
  type AgentLogins,
  type Driver,
  type DriverEffort,
  type DriverEvent,
  type DriverFix,
  type DriverImplId,
  type DriverModel,
  type DriverPromptOptions,
  type DriverQuota,
  type DriverQuotaUnavailableReason,
  type DriverQuotaWindow,
  type DriverRateLimit,
  type DriverRateWindow,
  type DriverReadiness,
  type DriverSession,
  type DriverStartOptions,
  type DriverTurn,
  type DriverUsage,
  type BackgroundTask,
  type FileChange,
  type KeptImage,
  type SeenImage,
  type InboxLine,
  type LogCard,
  type LogEndStatus,
  FOR_RESTART,
  type PersonalSetup,
  type PromptLine,
  type Question,
  type QuestionOption,
  type ReadyPrompt,
  type RotatedTurn,
  type RunAgent,
  type AgentSaved,
  type RunAgentOptions,
  type RunAgentReadyOptions,
  type SessionLog,
  type SessionLogOptions,
  type SignedIn,
  type LoginWho,
  type SignInSaid,
  type UsageWindow,
  type WrittenCard,
  type GivenItem,
} from './agent.js'
export { saidCall, type AgentCalls, type CallFamily, type CallKind, type CallWords, type SaidCall } from './calls.js'
export { OPENAGENT_DIR, type ProjectRef } from './project.js'
export { sessionsHome } from './sessions-home.js'
export { CALLER_ENV, callerEnv, callerFromEnv, callerNow, readCallersWith, guestOf, noreplyEmail, anyOwner, inTurnFor, ownedFor, ownsIt, whoseIs, sameLogin, teamCallerOf, type TeamCaller } from './team.js'
export { byField, byOf, byWords, isOpenAgent, personOf, sameBy, updatedCommitsOf, type By, type OpenAgentDid, type Person, type UpdatedCommits } from './by.js'
export { TEAM_FILE, mayEnter, ownersOf, readTeam, teamPath, teammateOf, withRoleNow, type Team, type TeamMember, type TeamPerson, type TeamSession } from './team-file.js'
export { projectLabels } from './project-labels.js'
export { originUrl, projectNameOf, remoteNames, repositoryAddress, repositorySpelling, type GitRunner } from './origin.js'
export { IMAGE_FILE_MAX_BYTES, imageDataUrl, imageFileType } from './image-file.js'
export { gitFoldersOf, keptGit, refFiles, repositoryStamp, type GitFolders } from './git-kept.js'
export { addressOfRemote, remoteHostOf, spellingOfRemote, typedRepository, type TypedRepository } from './repository-address.js'
export {
  PUBLISH_LEVELS,
  CONTEXT_CAPS,
  DEFAULT_CONTEXT_CAP,
  capWords,
  capsUnder,
  holdsFullWindow,
  LEAST_CONTEXT_CAP,
  agentOver,
  contextCapOf,
  startingContext,
  contextPickOf,
  isSkillName,
  installedPicksOf,
  type ContextPick,
  type Publish,
  type RunOptions,
  type AgentDriverOptions,
  type GithubOptions,
  type GitBranchesOptions,
  type WorksIn,
  worksInFolder,
  type SkillsOptions,
  type PluginsOptions,
  type ProfilesOptions,
  type RunFacts,
  type GitBranchesFacts,
  type ProjectsFacts,
  type CopyPullRequest,
  type GithubFacts,
  type PullRequest,
  type PullRequestRead,
  type PullRequestState,
  type PullRequestDiff,
  type PullRequestCheck,
  type PullRequestCheckState,
  type RunOutcome,
  type RunStatus,
  type RunInput,
  type RunContext,
  type RunAsking,
  type RunQuestion,
  type RunStep,
  type RunSkill,
  type SkillArgs,
  type RunSkills,
  type RunRequest,
  type RunRef,
  type RunReadiness,
  type RunSummary,
  type RunsWanted,
  type RunAct,
  type RunHost,
  type RunFound,
  LOCAL_HOST,
} from './run.js'
export type { RunEvent, RunFeedEvent, RunReplayed, RunPartial, ChoiceOption, ChoiceRequest, ChoiceBy, QuestionAnswered } from './run-event.js'
export { STOPPED_ACT, answeredQuestion, answersPrompt, continuationPrompt, limitGoOn, limitWindowWords, restartedPrompt, restartOf, ROOM_AGAIN_PROMPT, skipPrompt, switchedAccountPrompt, switchedNotice, switchedOf, type AccountSwitch } from './run-event.js'
export { AGENT_ID_ENV, runName } from './run-name.js'
export {
  PERSON,
  COMPUTER,
  projectScope,
  scopeKey,
  chainStore,
  changesOf,
  isStorePath,
  checkPath,
  isUnder,
  type Scope,
  type Changes,
  type ScopeFiles,
  type Update,
  type Store,
  type StoreBackend,
} from './store.js'
export { SETTING_SCOPES, SETTINGS_FILE, defineSetting, settingsIn, settingsAs, enabledSetting, ownEnabledSetting, type Setting, type SettingScope, type Settings } from './settings.js'
export { PERSON_INFO, isPersonName, isPictureAddress, type PersonInfo, PROFILES, NAME_RUNS, DEFAULT_PROFILE, builtInDefault, isProfileId, isProfileName, profileIdOf, profileOf, profileOptions, profilesIn, isPublishChoice, type Profile, type ProfileOptions, SCHEDULED_COMMANDS, SCHEDULED_COMMANDS_PAGE, type ScheduledCommands, type ScheduledCommandPicks, type SwitchedOnBy, switchedOnByOf, type SchedulePace, isBranchName, START_FROM, type StartFrom, PROJECTS, type ProjectRecord, PROJECT_COLORS, type ProjectColor, PROJECT_LABEL_MAX, PROJECT_DESCRIPTION_MAX, PROJECT_LOGO_MAX, PROJECT_REPOS_MAX, projectLabelOf, projectDescriptionOf, isProjectColor, isProjectLogo, projectReposOf, projectColorOf, projectColorsOf, projectInitials } from './catalog.js'
export type { GitAccess, AccountAccess, GitAccounts, HostAccounts, HostPerson, PushedAs, RunAccount } from './account.js'
export { ROUTE_PATH, type AppContext, type AppLifecycle, type AppStopping, type ProjectsLifecycle, type ProjectRemoval, type ProjectCleanup, type CleanupReport, type GivenFolder, type AppRoute, type AppStart, type AttentionFix, type AttentionMark, type AttentionItem, type AttentionArgs, type WaitingRun, type AppAttention, type Attention, type AttentionRead } from './app.js'
export type { AutomationLimit, AutomationLimitArgs, AutomationRoom } from './automation.js'
export type { AssignedAgents, IssueAssignedAgents } from './issue.js'
export type { MergedPullRequest, PullRequestMerged, PullRequestMergedArgs } from './pull-request.js'
export { COMMAND_NAME, type AppUninstall, type CliCommand } from './cli.js'
export { HOOK_NAMES, MODULE_NAME, defineModule, type NodeHooks, type HookName, type PluginInfo, type ModuleDefinition } from './module.js'
export { joinParts, splitParts, type ToldPart, type PartLength } from './told-part.js'
export { runPipeline, type OrderedStep, type StepError, type PipelineResult } from './pipeline.js'
export { createHooks, loadModules, loadDistribution, loadHandedDown, distributionItems, packageDirOf, DISTRIBUTION_ENV, type DistributionEntry, type DistributionPackage, type DistributionItem, type HandlerError, type HooksOptions, type GivenSkill, type Hooks } from './loader.js'
