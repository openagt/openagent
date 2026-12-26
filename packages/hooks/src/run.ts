import type { TeamCaller } from './team.js'
import type { By } from './by.js'
import type { DriverReadiness, InboxLine, Question, RunAgent } from './agent.js'
import type { RunFeedEvent } from './run-event.js'
import type { ProjectRef } from './project.js'
import type { ToldPart } from './told-part.js'
import type { Settings } from './settings.js'

/**
 * How much conversation a session holds (Dani's ask, 2026-12-03): a cap in tokens, under which its
 * agent compacts it (less usage, better answers, faster), or `full`, the model's whole window.
 */
export type ContextPick = number | 'full'

/** The cap a session holds when none is picked. */
export const DEFAULT_CONTEXT_CAP = 500_000

/** The least a cap may be: Claude Code takes no smaller window to compact at. */
export const LEAST_CONTEXT_CAP = 100_000

/** The caps a person picks among (#2598), the default with them: less is not worth a press. */
export const CONTEXT_CAPS = [200_000, DEFAULT_CONTEXT_CAP, 1_000_000] as const

/** A cap in words, as a person picks it: "200k", "1M", "1.5M". */
export function capWords(tokens: number): string {
  return tokens >= 1_000_000 ? `${Math.round(tokens / 100_000) / 10}M` : `${Math.round(tokens / 1_000)}k`
}

/**
 * The caps offered for a model whose window is `window` tokens (#2598): the ones under it, as a cap
 * at or above it is the model's full window (neither coding agent is told one then). All of them
 * where nobody said the window.
 */
export function capsUnder(window: number | undefined): number[] {
  return CONTEXT_CAPS.filter(cap => window === undefined || cap < window)
}

/** Whether a session given `pick` holds the model's full window: `full`, or a cap at or above the window. */
export function holdsFullWindow(pick: ContextPick, window: number | undefined): boolean {
  return pick === 'full' || (window !== undefined && pick >= window)
}

/** A context pick as a setting, a record or a command line keeps one, as far as it is one: `full`, or a whole number of tokens of at least {@link LEAST_CONTEXT_CAP}. */
export function contextPickOf(value: unknown): ContextPick | undefined {
  if (value === 'full') return 'full'
  const tokens = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= LEAST_CONTEXT_CAP ? tokens : undefined
}

/** The pick a run starts with and its record keeps: the one picked, else {@link DEFAULT_CONTEXT_CAP}. */
export function startingContext(pick: ContextPick | undefined): ContextPick {
  return pick ?? DEFAULT_CONTEXT_CAP
}

/**
 * The cap in tokens a run's recorded pick puts on its session: none for the model's full window.
 * A run records the pick it started with ({@link startingContext}), so a record with none is of a
 * run from before sessions were capped, which ran on the full window, and goes on with it.
 */
export function contextCapOf(pick: ContextPick | undefined): number | undefined {
  return typeof pick === 'number' ? pick : undefined
}

/**
 * A coding agent's options over the ones under them, a session's over its profile's: the model, the
 * effort and the account are one agent's own, so naming an agent takes none of them from under it,
 * but the account where it is the same agent. The rest goes field by field.
 */
export function agentOver(own: AgentDriverOptions, under: AgentDriverOptions): AgentDriverOptions {
  if (own.driver === undefined) return { ...under, ...own }
  const { driver, model: _model, effort: _effort, account, ...rest } = under
  return { ...rest, ...(account !== undefined && driver === own.driver ? { account } : {}), ...own }
}

/** How far a run takes its work when its agent finishes: a commit, its branch pushed, its pull request, or the request set to merge once its checks pass. */
export const PUBLISH_LEVELS = ['commit', 'branch', 'pr', 'merge'] as const
export type Publish = (typeof PUBLISH_LEVELS)[number]

/**
 * A run's options: one slice per module, each written by the module's control under the message
 * box, read by its run step, and kept on the run's record. A profile is a saved set of them. A
 * module's slice is declared here when the module moves onto the hooks.
 */
export interface RunOptions {
  /** Where the run runs, by its host's id (`RunHost.id`): this computer's when absent. */
  host?: string
  'agent-driver'?: AgentDriverOptions
  github?: GithubOptions
  'git-branches'?: GitBranchesOptions
  skills?: SkillsOptions
  /** The Auto menu's pick, which git-branches and github act on: how far the run takes its work; absent, only what its prompt asks. */
  publish?: Publish
  plugins?: PluginsOptions
  profiles?: ProfilesOptions
  /** On a machine shared by a team, who the run is for: their logins, and the shared ones, are the ones it uses. Set by the app, never picked. */
  caller?: TeamCaller
}

/** agent-driver's slice: the coding agent, its model and effort, its context cap, and the accounts its turns take. */
export interface AgentDriverOptions {
  /** The coding agent, by the name a person picks it by (`claude`, `codex`). */
  driver?: string
  model?: string
  effort?: string
  /** How much conversation the session holds before its agent compacts it ({@link contextCapOf}): tokens, or the model's full window; {@link DEFAULT_CONTEXT_CAP} when absent. */
  context?: ContextPick
  /** The account of the coding agent's the run starts on, by its name, the next one with room taking over at its limit; the first with room when absent, or when this computer has none by that name. */
  account?: string
  /** The Claude accounts the run's turns take, in order, as the Accounts page names them; every one of the computer's when none of them is on it. */
  claude?: string[]
  /** The Codex accounts, the same way. */
  codex?: string[]
}

/** github's slice: the account the run works as, and the branch its pull request goes into. */
export interface GithubOptions {
  /** One of OpenAgent's own GitHub accounts, by its login; the first OpenAgent has when absent. */
  account?: string
  /**
   * The thread on GitHub whose call started the run, by its address: its `account` is the one that
   * call works as, which may be another teammate's (Rom's `@suleimansh-agent` works as
   * suleimansh-agent), as no pick of the person's may.
   */
  calledOn?: string
  /** The branch the run's pull request goes into; the repository's default branch when absent. */
  prBase?: string
}

/** Where a run of a project works: the project's own folder, or a checkout and a branch of its own. */
export type WorksIn = 'folder' | 'branch'

/** Whether a run on these options works in the project's own folder ({@link GitBranchesOptions.worksIn}): it has no branch, and publishes nothing. */
export function worksInFolder(options: RunOptions | undefined): boolean {
  return options?.['git-branches']?.worksIn === 'folder'
}

/** git-branches' slice: where the run's own branch starts, or the branch it works on; and the repos it has as context. */
export interface GitBranchesOptions {
  /**
   * Where the run works: `folder`, the project's own folder as it is, on the branch it has out,
   * with the person's uncommitted edits and the files git ignores, no branch made and no commit
   * asked for; else a checkout of its own, on a branch of its own, which the options below are
   * about. Only a run started from the dashboard on a person's own computer is given the folder.
   */
  worksIn?: WorksIn
  /** A branch of this clone, or origin's copy of one; origin's default branch when absent. */
  base?: string
  /** A branch that exists, worked on in place of a fresh one: a person's pull request's. */
  branch?: string
  /**
   * The repos copied into the session's folder, each under its name there: where a run with no
   * project works, beside the checkout of a run in a project. `base` is the branch of its origin a
   * copy starts from, by its name; origin's default branch when none is named.
   */
  repos?: SessionRepo[]
  /**
   * The person's projects the session may bring in itself, each by its name and folder (Auto): its
   * agent is told their names, and its `add` command copies one into the session's folder.
   */
  projects?: SessionProject[]
}

/**
 * A repo a session has as context: the folder it is copied from, the name of its copy in the
 * session's folder, and the branch of origin's its copy starts from, by its name; origin's default
 * branch when none is named.
 */
export interface SessionRepo {
  name: string
  from: string
  base?: string
}

/**
 * A project the person has, which a session may bring in itself (Auto): its name, as the person
 * knows it, and its folder on this computer.
 */
export interface SessionProject {
  name: string
  dir: string
}

/** skills' slice: which of the project's own skills the run gets, and which of the skills installed on the computer. The modules' skills are their plugins' to switch (`PluginsOptions`). */
export interface SkillsOptions {
  /**
   * Which of the project's own skills the run gets: every one, none, or the ones named. Absent, its
   * profile's, and every one when that names none. A named skill the project does not have is not there.
   */
  project?: 'all' | 'none' | string[]
  /**
   * The skills installed on the computer (Settings › Skills) the run gets or goes without, by
   * name: `true` on, `false` off. Absent, its profile's; a skill neither names follows its project's
   * switch, else its own default, picked as it was installed. A named skill the computer does not
   * have is not there.
   */
  installed?: Record<string, boolean>
}

/** Whether a word is a skill's name, as a coding agent lists it and its text's front matter names it: `tickets`, `plan-tickets`. */
export function isSkillName(name: unknown): name is string {
  return typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name)
}

/**
 * A pick of installed skills ({@link SkillsOptions.installed}) as a profile, a record or the
 * environment keeps one, as far as it is one: each skill's name with `true` or `false`, anything
 * else left out; none when nothing is left.
 */
export function installedPicksOf(value: unknown): Record<string, boolean> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const picks = Object.entries(value).filter((entry): entry is [string, boolean] => isSkillName(entry[0]) && typeof entry[1] === 'boolean')
  return picks.length > 0 ? Object.fromEntries(picks) : undefined
}

/** The loader's own slice. */
export interface PluginsOptions {
  /** The enabled plugins this run goes without, by name: the loader calls none of their run hooks for it, so it gets none of their skills. A core module named here is still on. */
  without?: string[]
  /**
   * The plugins this leg goes with, by name, switched on where the run is or not: the loader calls
   * their run hooks for it, so it gets their skills and their steps. A scheduler's row that resumes
   * a run of another project brings its own plugin so (#2770). One named in `without` too goes without.
   */
  with?: string[]
}

/** profiles' slice: the profile the run is on, whose options it gets under the ones picked for it. */
export interface ProfilesOptions {
  /** The profile, by its id; Default when absent. */
  profile?: string
}

/**
 * What each module found out about a run, by the module's name: one module's steps hand the next
 * what they found (github reads the branch git-branches read back), and the run's record keeps it,
 * so a resume starts from it. A module's facts are declared here when the module moves onto the hooks.
 */
export interface RunFacts {
  'git-branches'?: GitBranchesFacts
  github?: GithubFacts
  projects?: ProjectsFacts
}

/** projects' facts: where on this computer the repos its project adds beside its own are. */
export interface ProjectsFacts {
  /**
   * The folders of the repos the run's project adds beside its own (`ProjectRecord.repos`), found
   * on this computer or cloned to it at `RunOrder.CLONE`: git-branches copies each into the
   * session's folder beside the repos picked for the run, as it copies those.
   */
  beside?: string[]
}

/** How a run's folder went once nothing works in it: reclaimed, with the branches that went with it, or kept and why. */
export type Reclaimed = { reclaimed: true; deleted?: string[] } | { reclaimed: false; reason: string }

/** git-branches' facts: the run's branch and where its own work begins on it, and how its checkout went. */
export interface GitBranchesFacts {
  /** The branch the run's work is on: the one its checkout was made on, then the one the agent left it on. None for a folder with no branch. */
  branch?: string
  /** The commit the run's own branch was made at, where its own work begins; none for a branch it was given. */
  baseCommit?: string
  /** The last commit of the run's work, once its main agent landed it: its branch is gone, and its work is read here. */
  landed?: string
  /** The run's branch was gone everywhere, and was made again for this resume from where its base is now. */
  again?: true
  /** How the run's checkout went once the run ended. */
  reclaimed?: Reclaimed
  /**
   * The copies of the run's repos (`GitBranchesOptions.repos`) made for this start of a run in a
   * project, beside its checkout: the folder they are in, the branch each is on, and the repos
   * copied now. The agent is told where they are, at `RunOrder.CONTEXT`.
   */
  copies?: { folder: string; branch: string; made: { name: string; from: string }[] }
  /** Every repo the session has a copy of, where its project adds some beside the ones its options name: what its record keeps. */
  repos?: SessionRepo[]
  /** The agent may bring in projects of the person's itself (`GitBranchesOptions.projects`): it was handed their names and folders. */
  bringsIn?: true
  /**
   * The work the person discarded, by the last commit of each branch it was on (the run's own, a
   * copy's): it no longer waits on them. The branch and its commits stay, and a commit made on it
   * since is new work, which waits again.
   */
  setAside?: string[]
}

/** A pull request, as a run's facts name it. */
export interface PullRequest {
  number: number
  url: string
}

/** How a pull request stands: a draft is open, and not asking for review yet. */
export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

/** The lines a pull request adds and takes out, as its git host counts its diff: its own `+N −N`. */
export interface PullRequestDiff {
  additions: number
  deletions: number
}

/**
 * How one check of a pull request's last commit stands: still to start, going, or ended, passed,
 * failed (a cancelled or timed-out one too: it is no word that the work is good) or skipped (a
 * skipped or neutral one, which GitHub's merge box counts as passing).
 */
export type PullRequestCheckState = 'waiting' | 'running' | 'passed' | 'failed' | 'skipped'

/** One check of a pull request's last commit, as its git host lists it: its name, how it stands, when it started and ended, and its page. */
export interface PullRequestCheck {
  name: string
  state: PullRequestCheckState
  startedAt?: string
  endedAt?: string
  /** Its page at the git host: a job's log, for a GitHub Actions check. */
  url?: string
}

/** What a module read of a pull request at its git host: the lists mark a run's request by it. */
export interface PullRequestRead {
  url: string
  state: PullRequestState
  /** Its title, which the jump finds the run by. */
  title?: string
  /** The branch it is from: a branch with an open request is published, and waits on no push. */
  branch?: string
  /** Its number, as its git host names it. */
  number?: number
  /** The lines it adds and takes out, as its git host counts its diff. */
  additions?: number
  deletions?: number
  /** The checks of its last commit, as its git host last listed them: none listed, none run. Read for open requests only. */
  checks?: PullRequestCheck[]
  /** The branch it goes into, when it conflicts with it: GitHub cannot merge it. Said with its checks, in the same read; unsaid with them, it does not conflict. */
  conflictsWith?: string
  /**
   * The run whose work it is, by its id, where the module that read it knows: a request a working
   * run opened, which its record names only once the run ends. The lists of runs mark it on the
   * run's row from then on: its page, its Changes and its row in the sidebar show it at once.
   */
  run?: string
  /** The run's copy of another repository it is from, by the copy's name, for a request of the run's that is a copy's (`run`): one of its `copyPrs`, not the project's. */
  repo?: string
}

/** A pull request of one of a run's copies of other repositories, by the copy's name in the session's folder, and the copy's branch it is from where that was read. */
export interface CopyPullRequest extends PullRequest {
  repo: string
  branch?: string
}

/** github's facts: the run's pull request, and the ones it opened before it. */
export interface GithubFacts {
  /** The login of the GitHub account the run works as, kept on its record: a resume goes on as it. */
  account?: string
  /** The pull request the run's branch has. */
  pr?: PullRequest
  /** The requests the run opened before that one, once it has had any. */
  earlierPrs?: PullRequest[]
  /** The requests of its copies of other repositories: every one it opened, each copy's oldest first (#2577). */
  copyPrs?: CopyPullRequest[]
}

/**
 * How a run ended, as its finishing steps read it: one that waits, waits on the question its last
 * turn asked; one paused, for an OpenAgent restart (#2452), goes on by itself once OpenAgent is back,
 * in the checkout it keeps.
 */
export type RunOutcome = { status: 'done' | 'stopped' | 'paused' } | { status: 'waiting'; question: string } | { status: 'failed'; error: string }

/** Where a run stands: working, or how it ended. */
export type RunStatus = 'working' | RunOutcome['status']

/** What a run resumes with: a message, or the answer to the question it stopped on. */
export interface RunInput {
  text?: string
  answer?: string
  /** Who said it: a person, or OpenAgent itself ({@link InboxLine}'s `by`). */
  by?: By
  /** With a message: how far the run takes its work from it on, when the person changed it: a level, or `nothing`. */
  publish?: Publish | 'nothing'
  /** With a message: the images it goes with, by the names this computer keeps them under ({@link DriverPromptOptions.images}). */
  images?: string[]
  /** With a message: the files it goes with, by the names this computer keeps them under ({@link DriverPromptOptions.files}). */
  files?: string[]
  /** With a message: the repos it gives the session, by their folders, each copied into the session's folder before the run goes on. */
  repos?: string[]
}

/**
 * What a run's steps share, from the first to the last: what one step sets, the next reads (the
 * skills step links into the worktree the workspace step made).
 */
export interface RunContext {
  readonly id: string
  /** The project the run is in; none for a session with no project. */
  readonly project?: ProjectRef
  /** What the person asked: the run's first prompt, also on a resume, which brings its own (`resume`). */
  readonly prompt: string
  /** What the run was started for, as whoever started it named it (`run --for`): a thread on the git host, by its address. */
  readonly for?: string
  readonly options: RunOptions
  /** What a resume brings; none on the run's first start. */
  readonly resume?: RunInput
  /** The folder the agent works in, set at `RunOrder.WORKSPACE`. */
  workspace?: string
  /** The skills the run's modules give it (`run.skills`), the plugins it goes without left out: linked where it works at `RunOrder.SKILLS`. */
  readonly skills: readonly RunSkill[]
  /** What the steps before `RunOrder.RUN` tell the agent: handed over with the first prompt the run's process sends, after an empty line each. A step gives the text; the pipeline says the plugin it is of. */
  readonly context: ToldPart[]
  /**
   * Variables the run works with, added at `RunOrder.ACCOUNTS`: the account it works as at its git
   * host, say. Its agent's environment gets them, and so does the run's own git (its checkout's
   * fetch, its record's push).
   */
  readonly env: Record<string, string>
  /** What each module found out about the run (github's pull request, git-branches' branch): kept on its record. */
  readonly facts: RunFacts
  /**
   * How the run asks the person, set before `RunOrder.RUN` by the module that asks (ask): a turn
   * that ends on a question then ends the run `waiting`, its question waiting for the answer that
   * resumes it. Without it, a turn that asks just ends the run: the person replies with a message.
   */
  asking?: RunAsking
  /** How the run ended: set by the agent's turns, read by the finishing steps. */
  outcome?: RunOutcome
  /** Aborted when the run is asked to stop. */
  readonly signal: AbortSignal
  readonly settings: Settings
}

/** How a run asks the person: what the module that asks set on its context (`RunContext.asking`). */
export interface RunAsking {
  /**
   * The question a turn's last message ends on, written the module's way (ask's `await-choices`
   * block); none for a message that asks nothing. A question the agent asked with a tool of its
   * own is the turn's already.
   */
  questionIn(text: string): Question | undefined
}

/** A question a run stopped on, as its record holds it: the agent's question, with the id an answer names it by. */
export interface RunQuestion extends Question {
  /** Its id in the run: the time it was asked, so a run's second question is not its first. */
  id: string
}

/** A step of the run pipeline. */
export interface RunStep {
  /** Where it stands: a `RunOrder`, or any number between. */
  order: number
  /** What it does, in a few words, for the run's log and its errors: "make the worktree". */
  name: string
  run(ctx: RunContext): void | Promise<void>
}

/** A skill a module hands its runs: linked into the run's worktree for every coding agent. */
export interface RunSkill {
  /** Its name, as its `SKILL.md` front matter says it. */
  name: string
  /** Its folder: `SKILL.md` and the files beside it. */
  dir: string | URL
  /** The command it teaches, by its package's bin name: linked into the worktree with it. */
  command?: string
}

/** What a module is asked its skills with. */
export interface SkillArgs {
  /** The project the run is in; none for a session with no project. */
  project?: ProjectRef
  /** The coding agent the run is on (`claude-code`): one with its own ask tool needs no skill that teaches asking. */
  agent?: Pick<RunAgent, 'id' | 'ownQuestionTool'>
  options?: RunOptions
}

/** A module's skills for a run: none where they do not apply (github's on a project that is not on GitHub). */
export type RunSkills = (args: SkillArgs) => RunSkill[] | Promise<RunSkill[]>

/** A run's own folder, while it has one: where its live record is, and its work too unless it works in the project's own. */
export interface RunFolder {
  /** The run's id. */
  id: string
  /** The folder, an absolute path. */
  path: string
  /** The branch it has out now, for one that has branches. */
  branch?: string
  /** The folder the run's work is in: this one, or the project's own for a run that works there. None where no work can be left, as in what stayed of a folder half removed. */
  work?: string
}

/** What the module that keeps the runs' folders is told of a run it may reclaim the folder of. */
export interface ReclaimedRun {
  /** Its record says how it ended. */
  recorded: boolean
  /** It had a message lately: a folder that holds no work is kept for its next one, with what it installed and built. */
  lately: boolean
  /** The commit its own branch was made at, when its record names one ({@link GitBranchesFacts.baseCommit}). */
  baseCommit?: string
  /** Whether the pull request of `branch` was merged with `tip` as the branch's last commit, asked of its git host. */
  merged(branch: string, tip: string): Promise<boolean>
}

/**
 * The runs' own folders (`run.folder`), as the module that makes them keeps them: a step of its own
 * makes a run's (`RunOrder.WORKSPACE`), and this finds it again and lets it go, in any process.
 * `place` is where runs are started: a project's folder, or the sessions home for the sessions with
 * no project. Without such a module, a run works in its place, and its host keeps its live record.
 */
export interface RunFolders {
  /** The place `folder` is in, from a run's own folder in it too: where a command started there finds its runs. Rejects outside every place. */
  placeOf(folder: string): Promise<string>
  /** The run's folder while it is there. */
  find(place: string, id: string): Promise<RunFolder | undefined>
  /** Every run's folder in `place` that is there now. */
  list(place: string): Promise<RunFolder[]>
  /** The run is deleted: its folder goes, whatever it holds. Throws, in words for the person, where it is left alone. */
  remove(place: string, id: string): Promise<void>
  /** Nothing of the run works any more, and it ended for good: its folder goes, unless it holds something still needed. */
  reclaim(place: string, id: string, run: ReclaimedRun): Promise<Reclaimed>
}

/** A run with repos beside its project, as the module that copies them is asked about it: its id, and the repos it has. */
export interface RunWithRepos {
  id: string
  repos: readonly SessionRepo[]
}

/**
 * The repos a session has beside its project (`run.repos`), as the module that copies them into it
 * keeps them. The ones a run starts with are that module's step's to copy; these are given to a run
 * already started. A repo the run has is not given again.
 */
export interface RunRepos {
  /** The repos in `folders`, as a run's options name them, beside the ones `run` has: the new ones alone, none copied. Throws, saying which, for a folder that is no repository. */
  named(folders: readonly string[], run?: RunWithRepos): Promise<SessionRepo[]>
  /** Copy the repos in `folders` into the session: the ones it has now, and what its agent is told of the copies made. */
  add(run: RunWithRepos, folders: readonly string[]): Promise<{ repos: SessionRepo[]; told?: string }>
  /** The repos its agent brought in itself, which `run` does not name yet. */
  found(run: RunWithRepos): Promise<SessionRepo[]>
  /** The folder of its copy named `name`. */
  folderOf(id: string, name: string): string
  /** Call `changed` when its agent may have brought one in, until the answer is called. */
  watch(id: string, changed: () => void): () => void
}

/** Starting a run, as a host is asked it. */
export interface RunRequest {
  /** The project the run is in; none for a session with no project. */
  project?: ProjectRef
  prompt: string
  /** The images the prompt goes with, by the names this computer keeps them under ({@link DriverPromptOptions.images}): only a host on this computer takes them. */
  images?: string[]
  /** The files the prompt goes with, by the names this computer keeps them under ({@link DriverPromptOptions.files}): only a host on this computer takes them. */
  files?: string[]
  options: RunOptions
  /**
   * The run's short name, as whoever starts the run is already asking for it, so the run does not
   * ask again; `false` where runs are not named (the person's setting). The host has it named when absent.
   */
  title?: Promise<string | undefined> | false
}

/** A run, as a host is asked about it: its id, and the project it is in; none for a session with no project. */
export interface RunRef {
  id: string
  project?: ProjectRef
}

/** What stands in the way of a run on a host: problems stop it, warnings do not, and a fix a press can run. */
export type RunReadiness = DriverReadiness

/** A run, as a host lists it and a page shows it: what it was asked, how it stands, and what its record keeps. */
export interface RunSummary {
  id: string
  /** The project it is in, by its id; none for a session with no project. */
  project?: string
  /** The host that has it, by its id (`RunHost.id`). */
  host: string
  status: RunStatus
  startedAt: string
  /** When its agent was last prompted, whoever or whatever sent it (a person, the scheduler, a module), a message it got while it worked too; its start, for a host that says none. */
  promptedAt?: string
  endedAt?: string
  /** Its short name, once something named it. */
  title?: string
  /** Set while that name is being asked for: a list holds the run's place for it then. */
  naming?: true
  prompt: string
  /** Whose run it is, by the email its record is kept under. */
  person?: string
  /** The scheduler's command that started it on its own, nobody asking (`update-tickets`): the run is the scheduler's, whoever's computer it is. */
  scheduled?: string
  /** The agent's account that started it, no person asking (an issue the account opened), by its username: a list puts a clock on its person's picture and names it. */
  startedBy?: string
  /** What it cost so far, in US dollars. */
  cost?: number
  /** How much of the model's context the conversation fills, as of its agent's newest model call, while a turn goes on too. */
  contextTokens?: number
  /** How much the model's context holds, as its coding agent said at the run's last turn. */
  contextWindow?: number
  /**
   * Working, since when its agent's turn is over and it waits, idle, on commands it runs in the
   * background: no question of the person's, nor work of the agent's. Absent while the agent
   * works, and on a run that ended.
   */
  backgroundSince?: string
  /** The most tokens of conversation its session holds before its agent compacts it ({@link contextCapOf}); none for the model's full window. */
  contextCap?: number
  /** The coding agent, its model and effort, and its latest recorded account. */
  agent?: { id: string; model?: string; effort?: string; account?: string }
  /** Its options, one slice per module, as its record keeps them: what its box's controls say. */
  options?: RunOptions
  /** The branch its work is on, as its record last said: the one its checkout was made on, then the one the agent left it on. None for a run on no branch. */
  branch?: string
  /** The branch it was told to start from, by its name, when not the project's main one: a person's own branch (`my/work`), or one of origin's (`origin/develop`). */
  base?: string
  /** The pull request its branch has, as its record keeps it. */
  pr?: PullRequest
  /** The pull requests it opened before that one, oldest first. */
  earlierPrs?: PullRequest[]
  /** The pull requests of its copies of other repositories, as its record keeps them. */
  copyPrs?: CopyPullRequest[]
  /** What each module found out about it beside that, as its record keeps it. */
  facts?: RunFacts
  /** The computer it runs or ran on, by its name. */
  computer?: string
  /** The ticket it works on, by its id. */
  ticket?: string
  /** The folder its agent works or worked in: what the paths of its tool calls are relative to. */
  workspace?: string
  /** The folder its work is in while that is there, on this computer, an absolute path: its own checkout, or the project's own folder, the person's too, for a run that works there ({@link worksInFolder}). */
  checkout?: string
  /** Its coding agent's own session, once it reported one, with the command that picks it back up in a terminal (`RunAgent.resumeCommand`). */
  session?: { id: string; resume?: string }
  /** It ended, and the process that ran it is still saving its record and cleaning up its checkout. */
  saving?: true
  /** Its record says it works, and the process that ran it is gone: nothing works on it, and its host's sweep ends it. */
  gone?: true
}

/** Which of a host's runs a list asks for, when not all of them; given both, a run must be both. */
export interface RunsWanted {
  /** These runs only, by id. */
  ids?: string[]
  /** The runs started at this time or later, ISO 8601. */
  since?: string
}

/** This computer's host, agent-driver's, by its id: where a run runs when no other host is picked. */
export const LOCAL_HOST = 'here'

/**
 * Where runs live and are read: this computer by default; a plugin may add another, such as a CI
 * runner. What a host refuses (a run that already ended, a coding agent that cannot start) throws,
 * its message in words for the person.
 */
/** What was done to a run from outside its agent, as its log keeps it (`RunEvent`'s `act`). */
export interface RunAct {
  act: string
  by?: By
}

export interface RunHost {
  /** What a run's options and records name it by. */
  id: string
  /** Its name in the "Run on" picker. */
  label: string
  /** What would stop a run started here with these options, asked before the Start. */
  check?(request: Pick<RunRequest, 'project' | 'options'>): Promise<RunReadiness>
  /** Start a run, answered as soon as the run has its id: the run goes on on its own. */
  start(request: RunRequest): Promise<{ id: string }>
  /** Go on with a run that ended or stopped on a question. */
  resume(run: RunRef, input: RunInput): Promise<void>
  /**
   * Say one line to a run: a working run takes it between two of its agent's steps, or when its
   * turn ends for a line sent for later; a run that has ended goes on with a message or an answer,
   * as `resume` does.
   */
  steer(run: RunRef, line: InboxLine): Promise<void>
  /**
   * Stop a working run: politely, letting the agent end its turn where it is; with `force`, at once.
   * `by`, who stopped it, goes in its log (`STOPPED_ACT`), on a host that keeps one.
   */
  stop(run: RunRef, opts?: { force?: boolean; by?: By }): Promise<void>
  /**
   * Write in a run's log what was done to it from outside its agent, and by whom (a press on its
   * page: a push, a merge): the `act` its page shows where it happened. None for a host that keeps
   * no log of its own.
   */
  note?(run: RunRef, act: RunAct): Promise<void>
  /**
   * Delete a run that is not working: its checkout, whatever it holds, and its record, so no list
   * has it any more. Its branch and their commits stay: they are git's. None for a host whose runs
   * cannot be deleted from here.
   */
  delete?(run: RunRef): Promise<void>
  /**
   * Write down on a run's record what a module found out about it once its process was gone: the
   * pull request a press opened (`github.pr`), the work a press landed (`git-branches.landed`, the
   * branch's last commit, with `baseCommit`, the commit its work began at). None for a host that
   * keeps no record.
   */
  record?(run: RunRef, facts: RunFacts): Promise<void>
  /** The runs it has in a project, or with no project, newest first: a working run as it stands now. */
  list(project?: ProjectRef, wanted?: RunsWanted): Promise<RunSummary[]>
  /**
   * A run's events from its start, the end-of-replay marker once they are in, then each one as it
   * comes with the message the agent is writing, until `signal` aborts; nothing for a run this host
   * does not have. A run that ended is followed still: a resume brings it more.
   */
  events?(run: RunRef, signal: AbortSignal): AsyncIterable<RunFeedEvent>
  /** The text a run's log names `name` (`GivenItem.kept`), as it was for the run; none when it is not kept here. None for a host that keeps none. */
  kept?(name: string): Promise<string | undefined>
}
