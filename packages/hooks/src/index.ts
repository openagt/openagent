// `@openagt/hooks`: what a module is, and the loader that says which modules are on. A module's Node part
// default-exports `defineModule({ name })` from its package's `./module` entry; a distribution lists
// the modules, and `loadDistribution` loads them. A package that calls what the modules give it says what
// that may be in its own `./plugin` entry (#3194): `@openagt/ui/plugin`, `@openagt/sessions/plugin`. The places
// of the dashboard a module's UI part fills are the dashboard's (`@openagt/ui/module`).
// Its server part's functions, which the UI part calls, are `@openagt/hooks/rpc` (`./rpc.ts`). The
// conventions every module's command keeps are `@openagt/hooks/command` (`./command.ts`), and a
// repository's address, read without git for browser-side code too, `@openagt/hooks/repository-address`.
export { OPENAGENT_DIR, type ProjectRef, type ProjectsLifecycle, type ProjectRemoval, type ProjectCleanup, type CleanupReport } from './project.js'
export { sessionsHome, sessionsHomeOf } from './sessions-home.js'
export { CALLER_ENV, callerEnv, callerFromEnv, callerNow, readCallersWith, guestOf, noreplyEmail, anyOwner, inTurnFor, ownedFor, ownsIt, whoseIs, sameLogin, personOf, teamCallerOf, type TeamCaller } from './team.js'
export { TEAM_FILE, mayEnter, ownersOf, readTeam, teamPath, teammateOf, withRoleNow, type Team, type TeamMember, type TeamPerson, type TeamSession } from './team-file.js'
export { projectLabels } from './project-labels.js'
export { originUrl, projectNameOf, remoteNames, repositoryAddress, repositorySpelling, type GitRunner } from './origin.js'
export { IMAGE_FILE_MAX_BYTES, imageDataUrl, imageFileType } from './image-file.js'
export { gitFoldersOf, keptGit, refFiles, repositoryStamp, type GitFolders } from './git-kept.js'
export { addressOfRemote, remoteHostOf, spellingOfRemote, typedRepository, type TypedRepository } from './repository-address.js'
export {
  LEAST_CONTEXT_CAP,
  contextPickOf,
  isSkillName,
  installedPicksOf,
  type ContextPick,
  type Publish,
  type RunOptions,
  type AgentDriverOptions,
  type AgentPicks,
  type ProfileAgentOptions,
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
  type RunStatus,
  type RunQuestion,
  type RunSummary,
  type RunsWanted,
} from './run.js'
export { AGENT_ID_ENV, runName } from './run-name.js'
export { dataScopeAt } from './data-scope.js'
export { SETTING_SCOPES, SETTINGS_FILE, defineSetting, settingsIn, settingsAs, enabledSetting, ownEnabledSetting, type Setting, type SettingScope, type Settings } from './settings.js'
export { PERSON_INFO, isPersonName, isPictureAddress, type PersonInfo, PROFILES, DEFAULT_PROFILE, builtInDefault, isProfileId, isProfileName, profileIdOf, profileOf, profilesIn, isPublishChoice, type Profile, type ProfileOptions, SCHEDULED_COMMANDS, SCHEDULED_COMMANDS_PAGE, type ScheduledCommands, type ScheduledCommandPicks, type SwitchedOnBy, switchedOnByOf, type SchedulePace, isBranchName, START_FROM, type StartFrom, PROJECTS, type ProjectRecord, PROJECT_COLORS, type ProjectColor, PROJECT_LABEL_MAX, PROJECT_DESCRIPTION_MAX, PROJECT_LOGO_MAX, PROJECT_REPOS_MAX, projectLabelOf, projectDescriptionOf, isProjectColor, isProjectLogo, projectReposOf, projectColorOf, projectColorsOf, projectInitials } from './catalog.js'
export { MODULE_NAME, defineModule, type PluginInfo, type ModuleDefinition } from './module.js'
export { createHooks, loadModules, loadDistribution, loadHandedDown, distributionItems, packageDirOf, DISTRIBUTION_ENV, type DistributionEntry, type DistributionPackage, type DistributionItem, type HandlerError, type HooksOptions, type Hooks, type PackageHooks } from './loader.js'
