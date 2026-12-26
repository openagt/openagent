import { isSkillName } from './names.js'
import type { DataWrite } from '@openagt/local-data'
import { byOf, contextPickOf, installedPicksOf, isProfileId, MODULE_NAME, PROJECTS, teamCallerOf, type AgentDriverOptions, type ContextPick, type ReclaimedRun, type RunOptions, type SessionProject, type SessionRepo, type Settings, type TeamCaller } from '@openagt/hooks'
import type { InstalledSkillsPick, ProjectSkillsPick } from './profile.js'
import { deleteRun, writeRun, type RecordDeps } from '../record-store.js'
import { type AnyDiaryLine, type RunCard } from '../record.js'
import type { AgentPick } from '../inbox.js'

/**
 * A run in flight is a run record (#1774): the `logs` skill's card in the project's data,
 * written before the agent is spawned with `status: running` and this tool's own mark
 * under `caller`, and written again when the run ends — same id, same file — with how it went.
 * One file for the run's whole life, and every process reads the same
 * running cards (a scheduler counts them against its caps). No pid is held anywhere: a restart
 * loses nothing.
 *
 * A running card from another machine is that machine's: only its own sweep, or a person, changes
 * it. A machine that never comes back leaves its card running, on purpose: nothing here guesses that a run it cannot see is dead.
 */

/** How far a run takes its work when its agent finishes: a commit, its branch pushed, its pull request, or the request set to merge once its checks pass. */
export const PUBLISH_LEVELS = ['commit', 'branch', 'pr', 'merge'] as const
export type Publish = (typeof PUBLISH_LEVELS)[number]

export function isPublish(value: unknown): value is Publish {
  return (PUBLISH_LEVELS as readonly unknown[]).includes(value)
}

/** The word that takes a run's level away on a resume or a message (`--publish nothing`): from there on its prompt goes as written. */
export const NO_PUBLISH = 'nothing'

/**
 * A level a run is given part way, by a resume or a message (`--publish`, an inbox line's
 * `publish`): one of the levels, or `null` for {@link NO_PUBLISH}; any other word is no change.
 */
export function publishChange(word: string | undefined): Publish | null | undefined {
  return isPublish(word) ? word : word === NO_PUBLISH ? null : undefined
}

/** This tool's mark on a card, under `caller.runner`. */
export interface RunnerMark extends Lasting {
  /** The machine that started it. */
  host: string
  /** The run's process on that machine, while it runs. */
  pid?: number
  /**
   * Who resumed the run last, and when (`run --resume --row`): a scheduler's row, which counts the
   * run as its own from then on; and the plugin whose skill gives that row (`--plugin`), which the
   * leg goes with wherever it is switched off, a leg a restart paused too. Not kept past the next resume.
   */
  resumed?: { by: string; at: string; plugin?: string }
}

/**
 * What a mark keeps for the run's whole life, a resume included: its publish level,
 * where it started, where its pull request goes, the account it works as, what it was started for,
 * the repos it has, its agent and the session's picks: the plugins it goes without, the project's skills it gets.
 */
export interface Lasting {
  /** How far the run takes its work when its agent finishes (`run --publish`): a commit, the branch, its pull request, or the request set to merge; absent, only what its prompt asks. */
  publish?: Publish
  /** What this run's own branch started from (`run --base`): a branch of this clone, or origin's copy of one (`refs/remotes/origin/<branch>`, {@link originBranch}); origin's default branch when absent. */
  base?: string
  /** The run works in the project's own folder (`run --in-folder`), on the branch it has out; in a checkout and on a branch of its own when absent. */
  inFolder?: true
  /** The branch the run's pull request goes into (`run --pr-base`); the repository's default branch when absent. */
  prBase?: string
  /** The account the run worked as at the git host, last time it ran. */
  gitAccount?: string
  /** The commit this run's own branch was made at: where the run's own work begins. Absent for a run given a branch that existed. */
  baseCommit?: string
  /** What the run was started for, as whoever started it names it (`run --for`): a thread on the git host, its address, so the next call there finds this run. */
  for?: string
  /** How much conversation its session holds (`run --context`): a cap in tokens, or the model's full window; the default cap when absent. */
  context?: ContextPick
  /**
   * The model and the effort a message picked since the run started (its Session setup, or a resume
   * that names them), which it goes on with: over the ones it was started on. Absent while none was picked.
   */
  picked?: AgentPick
  /** The repos a session has as context (`run --repos`), each a copy in its folder. */
  repos?: SessionRepo[]
  /** The person's projects the session may bring in itself (`run --projects`), by name and folder. */
  projects?: SessionProject[]
  /** The profile the run is on, by its id (`OPENAGENT_PROFILE`): each leg runs on its options as it stands then; Default when absent. */
  profile?: string
  /** The enabled plugins the run goes without (`OPENAGENT_PLUGINS_WITHOUT`), by name: the session's pick, none of them for an empty list; its profile's when absent. */
  pluginsWithout?: string[]
  /** Which of the project's own skills stay in the run's checkout (`OPENAGENT_PROJECT_SKILLS`), the session's pick: every one, none, or the ones named; its profile's when absent, and every one when that names none. */
  projectSkills?: ProjectSkillsPick
  /** Which of the skills installed on the computer the run gets or goes without (`OPENAGENT_INSTALLED_SKILLS`), the session's pick, by name; its profile's when absent, and each one's default where neither names it. */
  installedSkills?: InstalledSkillsPick
  /** On a machine shared by a team, who the run was started for (`OPENAGENT_CALLER`): every leg takes their logins, and the shared ones. */
  startedFor?: TeamCaller
  /** The scheduler's row that started it on its own, nobody asking, by its command's name (`update-tickets`): none for a run someone's words called for, or a person started by hand. */
  scheduled?: string
  /** The agent's account that started it, no person asking (an issue the account opened), by its username: a list puts a clock on its person's picture and names it. */
  startedBy?: string
}

/** The repos a mark names, as far as they are repos: anything else there is left out. */
function reposOf(value: unknown): SessionRepo[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.flatMap(repo => (repo && typeof repo === 'object' && typeof repo.name === 'string' && typeof repo.from === 'string' ? [{ name: repo.name as string, from: repo.from as string, ...(typeof repo.base === 'string' ? { base: repo.base as string } : {}) }] : []))
}

/** The projects a mark names, as far as they are projects: anything else there is left out. */
function projectsOf(value: unknown): SessionProject[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.flatMap(project => (project && typeof project === 'object' && typeof project.name === 'string' && typeof project.dir === 'string' ? [{ name: project.name as string, dir: project.dir as string }] : []))
}

/** The mark a card carries, or `undefined` for a run this tool did not start. */
export function runnerMark(card: RunCard): RunnerMark | undefined {
  const mark = card.caller?.['runner']
  if (!mark || typeof mark !== 'object') return undefined
  const { host, pid, resumed } = mark as Record<string, unknown>
  if (typeof host !== 'string') return undefined
  const by = resumed && typeof resumed === 'object' ? (resumed as Record<string, unknown>) : {}
  return { host, ...(typeof pid === 'number' ? { pid } : {}), ...lasting(mark as Record<string, unknown>), ...(typeof by['by'] === 'string' && typeof by['at'] === 'string' ? { resumed: { by: by['by'], at: by['at'], ...(typeof by['plugin'] === 'string' ? { plugin: by['plugin'] } : {}) } } : {}) }
}

/**
 * The pull requests the run opened before the one its card names, oldest first, under
 * `caller.earlierPrs`: a run that moved its work to a new branch opened a request for each, and
 * the card's own `pr` is only the last.
 */
export function earlierPrs(card: RunCard): { number: number; url: string }[] {
  const prs = card.caller?.['earlierPrs']
  if (!Array.isArray(prs)) return []
  return prs.flatMap(pr => (pr && typeof pr === 'object' && typeof pr.number === 'number' && typeof pr.url === 'string' ? [{ number: pr.number as number, url: pr.url as string }] : []))
}

/** A list of names, as a mark keeps one, each one `isName` says is one; nothing for anything else, or an empty list. */
const namesOf = (value: unknown, isName: (name: unknown) => boolean): string[] | undefined => (Array.isArray(value) && value.length > 0 && value.every(isName) ? (value as string[]) : undefined)
const isPluginName = (name: unknown): boolean => typeof name === 'string' && MODULE_NAME.test(name)
/** The plugins a mark says the run goes without: an empty list too, a pick of none over its profile's. */
const pluginsOf = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every(isPluginName) ? (value as string[]) : undefined)

/** A pick of the model and the effort as a mark keeps it: each a word, or left out. */
function agentPickOf(value: unknown): AgentPick | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { model, effort } = value as Record<string, unknown>
  return { ...(typeof model === 'string' && model !== '' ? { model } : {}), ...(typeof effort === 'string' && effort !== '' ? { effort } : {}) }
}

/** What `mark` keeps for the run's whole life ({@link Lasting}), as far as each is what it should be: anything else there is left out. */
export function lasting(mark: { [K in keyof Lasting]?: unknown }): Lasting {
  const repos = reposOf(mark.repos)
  const projects = projectsOf(mark.projects)
  const pluginsWithout = pluginsOf(mark.pluginsWithout)
  const projectSkills = mark.projectSkills === 'all' || mark.projectSkills === 'none' ? mark.projectSkills : namesOf(mark.projectSkills, isSkillName)
  const installedSkills = installedPicksOf(mark.installedSkills)
  const startedFor = teamCallerOf(mark.startedFor)
  const context = contextPickOf(mark.context)
  const picked = agentPickOf(mark.picked)
  return {
    ...(isPublish(mark.publish) ? { publish: mark.publish } : {}),
    ...(typeof mark.base === 'string' ? { base: mark.base } : {}),
    ...(mark.inFolder === true ? { inFolder: true as const } : {}),
    ...(typeof mark.prBase === 'string' ? { prBase: mark.prBase } : {}),
    ...(typeof mark.gitAccount === 'string' ? { gitAccount: mark.gitAccount } : {}),
    ...(typeof mark.baseCommit === 'string' ? { baseCommit: mark.baseCommit } : {}),
    ...(typeof mark.for === 'string' ? { for: mark.for } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(picked !== undefined ? { picked } : {}),
    ...(repos !== undefined && repos.length > 0 ? { repos } : {}),
    ...(projects !== undefined && projects.length > 0 ? { projects } : {}),
    ...(isProfileId(mark.profile) ? { profile: mark.profile } : {}),
    ...(pluginsWithout ? { pluginsWithout } : {}),
    ...(projectSkills !== undefined ? { projectSkills } : {}),
    ...(installedSkills !== undefined ? { installedSkills } : {}),
    ...(startedFor !== undefined ? { startedFor } : {}),
    ...(typeof mark.scheduled === 'string' && isSkillName(mark.scheduled) ? { scheduled: mark.scheduled } : {}),
    ...(typeof mark.startedBy === 'string' && byOf({ login: mark.startedBy }) !== undefined ? { startedBy: mark.startedBy } : {}),
  }
}

/** The card a run starts with. */
export function markerCard(run: { id: string; startedAt: string; prompt: string; driver: string; model?: string; mark: RunnerMark }): RunCard {
  return {
    id: run.id,
    startedAt: run.startedAt,
    status: 'running',
    intent: run.prompt,
    driver: run.driver,
    ...(run.model !== undefined ? { model: run.model } : {}),
    // `host` as the run's live card has it too: a reader tells this machine's runs from another's by it.
    caller: { runner: run.mark, host: run.mark.host, ...forReaders(run.mark, agentAsked(run.driver, run.model)) },
  }
}

/**
 * What a reader of the card finds beside `host`, outside this tool's mark: the
 * name of the branch it was started from when it was told one, the branch its pull request goes into, the account it worked as at the git host, the commit its own work begins at, which its
 * changes are measured from, and how far it takes its work, which a dashboard shows and offers to
 * change, and what it was started for, which a git host's check reads to find the run a thread has,
 * and the repos a session with no project has, which its page shows.
 */
export function forReaders(mark: Lasting, agent: AgentDriverOptions = {}): Lasting & { options?: RunOptions } {
  // The run's options, one slice per module, as the run was asked them: what its box's controls say.
  const options = { ...(Object.keys(agent).length > 0 ? { 'agent-driver': agent } : {}), ...markOptions(mark) }
  return {
    ...(Object.keys(options).length > 0 ? { options } : {}),
    ...(mark.base !== undefined ? { base: originBranch(mark.base) ?? mark.base } : {}),
    ...(mark.prBase !== undefined ? { prBase: mark.prBase } : {}),
    ...(mark.gitAccount !== undefined ? { gitAccount: mark.gitAccount } : {}),
    ...(mark.baseCommit !== undefined ? { baseCommit: mark.baseCommit } : {}),
    ...(mark.publish !== undefined ? { publish: mark.publish } : {}),
    ...(mark.for !== undefined ? { for: mark.for } : {}),
    ...(mark.repos !== undefined ? { repos: mark.repos } : {}),
    ...(mark.profile !== undefined ? { profile: mark.profile } : {}),
    ...(mark.pluginsWithout !== undefined ? { pluginsWithout: mark.pluginsWithout } : {}),
    ...(mark.projectSkills !== undefined ? { projectSkills: mark.projectSkills } : {}),
    ...(mark.installedSkills !== undefined ? { installedSkills: mark.installedSkills } : {}),
    ...(mark.startedFor !== undefined ? { startedFor: mark.startedFor } : {}),
  }
}

/** agent-driver's slice of a run's options, as its card keeps it: the coding agent the run is on, its model and how hard it thinks. */
export function agentAsked(driver: string, model?: string, effort?: string): AgentDriverOptions {
  return { driver, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/**
 * The run's options, one slice per module, as its mark keeps what it was asked: where it starts and
 * where its pull request goes, the account it works as, the repos it has, its profile and the
 * session's picks over it; the profile's own picks are not in them.
 */
export function markOptions(mark: Lasting): RunOptions {
  const branches = { ...(mark.inFolder ? { worksIn: 'folder' as const } : {}), ...(mark.base !== undefined ? { base: mark.base } : {}), ...(mark.repos !== undefined ? { repos: mark.repos } : {}), ...(mark.projects !== undefined ? { projects: mark.projects } : {}) }
  // A run the scheduler started for a call on the git host works as the account that call named: the github module lets it.
  const github = { ...(mark.prBase !== undefined ? { prBase: mark.prBase } : {}), ...(mark.gitAccount !== undefined ? { account: mark.gitAccount } : {}), ...(mark.for !== undefined ? { calledOn: mark.for } : {}) }
  const skills = { ...(mark.projectSkills !== undefined ? { project: mark.projectSkills } : {}), ...(mark.installedSkills !== undefined ? { installed: mark.installedSkills } : {}) }
  return {
    ...(mark.publish !== undefined ? { publish: mark.publish } : {}),
    ...(Object.keys(branches).length > 0 ? { 'git-branches': branches } : {}),
    ...(Object.keys(github).length > 0 ? { github } : {}),
    ...(Object.keys(skills).length > 0 ? { skills } : {}),
    ...(mark.pluginsWithout !== undefined ? { plugins: { without: mark.pluginsWithout } } : {}),
    ...(mark.profile !== undefined ? { profiles: { profile: mark.profile } } : {}),
    // On a machine shared by a team, whom the run is for: every step reads it (the account it works as at the git host).
    ...(mark.startedFor !== undefined ? { caller: mark.startedFor } : {}),
  }
}

/** The branch of origin's a base names by its full name (`refs/remotes/origin/main`), as a person reads it; nothing for a branch of this clone. */
export function originBranch(base: string): string | undefined {
  return /^refs\/remotes\/origin\/(.+)$/.exec(base)?.[1]
}

/** What the reclaim of a run's folder is told: the commit its branch was made at, when its mark names one. */
export function startOf(card: RunCard): Pick<ReclaimedRun, 'baseCommit'> {
  const baseCommit = runnerMark(card)?.baseCommit
  return baseCommit !== undefined ? { baseCommit } : {}
}

/**
 * The folders of the projects on this computer's list, read off `settings` each time they are
 * asked: what a session with no project is recorded in beside the sessions home, of the ones it
 * has a copy of (`RecordDeps.projects`).
 */
export function projectFolders(settings: () => Promise<Pick<Settings, 'get'>>): () => Promise<string[]> {
  return async () => (await (await settings()).get(PROJECTS)).map(record => record.path)
}

/** Record the run's card before its agent exists. */
export function writeMarker(repo: string, card: RunCard, deps: RecordDeps = {}): Promise<DataWrite> {
  return writeRun(repo, card, [], deps)
}

/** Take a marker back: a scheduler lost a cap to another's marker, so this run never starts. */
export function withdrawMarker(repo: string, id: string, deps: RecordDeps = {}): ReturnType<typeof deleteRun> {
  return deleteRun(repo, id, deps)
}

/** Record how a run went: its card and its diary, over the marker. */
export function recordRun(repo: string, card: RunCard, diary: readonly AnyDiaryLine[], deps: RecordDeps = {}): Promise<DataWrite> {
  return writeRun(repo, card, diary, deps)
}

/**
 * Record a run again without its branch when the reclaim deleted that branch: one that held
 * nothing goes with its checkout, and the record must not name a branch that is gone. Written
 * after the reclaim rather than reclaiming first, so the record never says `running` with no
 * checkout behind it. Nothing is written when the branch stayed.
 */
export async function recordBranchGone(repo: string, card: RunCard, diary: readonly AnyDiaryLine[], deleted: readonly string[] | undefined, deps: RecordDeps = {}): Promise<DataWrite | undefined> {
  if (card.branch === undefined || !deleted?.includes(card.branch)) return undefined
  const branchless: RunCard = { ...card }
  delete branchless.branch
  return recordRun(repo, branchless, diary, deps)
}
