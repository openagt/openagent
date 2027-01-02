import { readdir, readFile, realpath, rename, stat, utimes } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { configFile, isPidAlive } from '@openagt/agent-driver'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import { foldersOf, sessionsHome, writeFileWhole } from '@openagt/local-data'

/**
 * Two migrations, to delete once the team's computers have started an OpenAgent that has them. The
 * files an OpenAgent before #3454 wrote name things in its words (a session was a "run", an
 * automation a "row" or a "command"); those before #3481 call an agent provider a "coding agent". They
 * are converted once, as OpenAgent starts, before it reads any of them: the rest of the code knows
 * the new names only.
 *
 * An update leaves the sessions at work (#3244), and the processes of the old version go on writing
 * the old names. So each is paused first, as a service's stop pauses it, and goes on in a process of
 * the new version once OpenAgent is up; the old version's schedulers are stopped, and started
 * again with it.
 *
 * Stopped half way, it goes on where it was at the next start: the folders it renames are written
 * down first, since a folder may take the name another had, and the files read the same converted
 * twice.
 */

/** What is there once a computer's files are converted, or while they are: in this computer's own folder. */
const PROGRESS_FILE = 'stored-names.json'

/** The folders to rename, in order, and how many are; `converted` once all of #3454 is done, `agentProvider` once all of #3481 is. */
type Progress = { renames: [from: string, to: string][]; renamed: number } | { converted: string; agentProvider?: string }

export interface StoredNamesDeps {
  git?: GitRunner
  isAlive?: (pid: number) => boolean
  kill?: (pid: number, signal: NodeJS.Signals) => void
  log?: (line: string) => void
  /** How long the sessions at work get to pause. */
  waitMs?: number
  everyMs?: number
}

/** How long the sessions at work get to pause: as long as a service's stop gives them. */
const PAUSE_WAIT_MS = 60_000

/** Convert the files of this computer's OpenAgent that say the old names; nothing when that is done. */
export async function convertStoredNames(env: NodeJS.ProcessEnv = process.env, deps: StoredNamesDeps = {}): Promise<void> {
  const { personal, computer } = foldersOf(env)
  const progressPath = join(computer, PROGRESS_FILE)
  const before = (await readJson(progressPath)) as Progress | undefined
  if (before !== undefined && 'converted' in before && before.agentProvider !== undefined) return
  const at: Places = { env, personal, computer, home: sessionsHome(env), projects: await projectDirs(join(computer, 'data', 'settings.json')) }
  const keep = (next: Progress): Promise<void> => writeFileWhole(progressPath, `${JSON.stringify(next, null, 2)}\n`)
  let converted: string
  if (before !== undefined && 'converted' in before) {
    await pause([...at.projects, at.home], 'sessions', deps)
    converted = before.converted
  } else {
    await pause([...at.projects, at.home], 'runs', deps)
    await convertSessionNames(at, before, keep, deps)
    converted = new Date().toISOString()
    await keep({ converted })
  }
  for (const folder of await recordFolders(at)) await convertRecords(folder, AGENT_PROVIDER_NAMES)
  await keep({ converted, agentProvider: new Date().toISOString() })
}

/** Where OpenAgent's files are on this computer. */
interface Places {
  env: NodeJS.ProcessEnv
  personal: string
  computer: string
  home: string
  projects: string[]
}

/** The names of #3454: sessions, automations, and the rest of the dashboard's words. */
async function convertSessionNames({ env, personal, computer, home, projects }: Places, before: Extract<Progress, { renamed: number }> | undefined, keep: (next: Progress) => Promise<void>, deps: StoredNamesDeps): Promise<void> {
  let progress = before ?? { renames: await foldersToRename(personal, [...projects, home]), renamed: 0 }
  await keep(progress)
  for (const [from, to] of progress.renames.slice(progress.renamed)) {
    // Gone already: renamed as OpenAgent was stopped, before it was written down.
    if (await isFolder(from)) await rename(from, to)
    progress = { ...progress, renamed: progress.renamed + 1 }
    await keep(progress)
  }

  for (const folder of await recordFolders({ personal, home, projects })) await convertRecords(folder, SESSION_NAMES)
  for (const dir of [...projects, home]) {
    await convertJson(join(dir, '.scheduler', 'state.json'), schedulerState)
    for (const look of ['replies.json', 'issues.json']) await convertJson(join(dir, '.git', 'openagent', look), replyCheck)
    await convertBranchMarks(dir, deps.git ?? nodeGitRunner())
  }
  for (const copy of await foldersUnderHome(home)) await convertBranchMarks(copy, deps.git ?? nodeGitRunner())
  await convertJson(join(home, '.openagent', 'github-auto-reply', 'unheard.json'), replyCheck)
  await convertJson(join(computer, 'data', 'settings.json'), settings)
  await convertJson(join(personal, 'person', 'settings.json'), settings)
  for (const folder of await dataFolders(personal)) await convertJson(join(folder, 'settings.json'), settings)
  const own = configFile('openagent.json', env)
  const people = await foldersIn(join(dirname(own), 'openagent-people'))
  for (const file of [own, ...people.map(person => join(person, 'openagent.json'))]) await convertJson(file, preferences)
  await convertJson(configFile('openagent-github.json', env), githubAccounts)
}

// The folders.

/** Where a project's data keeps its sessions' records, and those of sessions of elsewhere that had a copy of it. */
const SESSIONS = 'sessions'
const ELSEWHERE = 'sessions-elsewhere'

/** The folders with an old name, each with its new one, in an order in which each new name is free when its turn comes. */
async function foldersToRename(personal: string, dirs: readonly string[]): Promise<[string, string][]> {
  const renames: [string, string][] = []
  const noProject = join(personal, 'no-project')
  // The records of the sessions with no project were under `sessions/agents/`.
  if (await isFolder(join(personal, 'sessions'))) renames.push([join(personal, 'sessions'), noProject])
  if (await isFolder(join(personal, 'sessions', 'agents'))) renames.push([join(noProject, 'agents'), join(noProject, SESSIONS)])
  for (const folder of await foldersBelow(join(personal, 'projects'))) {
    if (await holdsRecords(join(folder, 'sessions'))) renames.push([join(folder, 'sessions'), join(folder, ELSEWHERE)])
    if (await holdsRecords(join(folder, 'agents'))) renames.push([join(folder, 'agents'), join(folder, SESSIONS)])
  }
  for (const dir of dirs) if (await isFolder(join(dir, '.agent-runner', 'runs'))) renames.push([join(dir, '.agent-runner', 'runs'), join(dir, '.agent-runner', 'sessions')])
  return renames
}

/** The folders that may hold a project's data, or that of the sessions with no project. */
async function dataFolders(personal: string): Promise<string[]> {
  return [join(personal, 'no-project'), ...(await foldersBelow(join(personal, 'projects')))]
}

/** The folders with sessions' cards, logs and waiting lines: in each project's data, in each copy a session works in, and beside the project. */
async function recordFolders({ personal, home, projects }: Pick<Places, 'personal' | 'home' | 'projects'>): Promise<string[]> {
  const found: string[] = []
  for (const folder of await dataFolders(personal)) for (const name of [SESSIONS, ELSEWHERE]) found.push(...(await foldersIn(join(folder, name))))
  for (const dir of [...projects, home]) {
    for (const copy of [dir, ...(await foldersIn(join(dir, '.branches'))), ...(dir === home ? await foldersUnderHome(home) : [])]) found.push(join(copy, '.openagent'))
    found.push(join(dir, '.agent-runner', 'sessions'))
  }
  return found
}

/** Whether `dir` is a folder of records, by its name and by what is in it, one folder per person: a project kept by its path may be in a folder named as one. */
async function holdsRecords(dir: string): Promise<boolean> {
  if (!['agents', SESSIONS, ELSEWHERE].includes(basename(dir))) return false
  for (const who of await foldersIn(dir)) if ((await readdir(who)).some(name => /^[\w-]+\.jsonl?$/.test(name) && name !== 'settings.json')) return true
  return false
}

/** Every folder under `dir`, but what is in a folder of records. */
async function foldersBelow(dir: string): Promise<string[]> {
  const found: string[] = []
  for (const folder of await foldersIn(dir)) if (!(await holdsRecords(folder))) found.push(folder, ...(await foldersBelow(folder)))
  return found
}

/** The folders of the sessions with no project, and their copies of repositories. */
async function foldersUnderHome(home: string): Promise<string[]> {
  const sessions = await foldersIn(home)
  return [...sessions, ...(await Promise.all(sessions.map(foldersIn))).flat()]
}

async function foldersIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name))
}

const isFolder = (path: string): Promise<boolean> => stat(path).then(found => found.isDirectory(), () => false)

/** The projects on this computer's list whose folder is there. */
async function projectDirs(settingsPath: string): Promise<string[]> {
  const listed = asMap(await readJson(settingsPath))['projects.list']
  const dirs = asList(listed).flatMap(project => (typeof project['path'] === 'string' ? [project['path']] : []))
  const there = await Promise.all(dirs.map(isFolder))
  return dirs.filter((_, i) => there[i])
}

// The processes of the version before.

/** Pause the sessions at work in `dirs`, each with its lock in `.agent-runner/<locksIn>`, and stop their schedulers, and wait for them to end. One that does not is left: it is said. */
async function pause(dirs: readonly string[], locksIn: 'runs' | 'sessions', deps: StoredNamesDeps): Promise<void> {
  const isAlive = deps.isAlive ?? isPidAlive
  const kill = deps.kill ?? ((pid, signal) => void process.kill(pid, signal))
  const told = new Map<number, string>()
  const tell = (pid: number, signal: NodeJS.Signals, what: string): void => {
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isAlive(pid)) return
    try {
      kill(pid, signal)
      told.set(pid, what)
    } catch {
      // Gone between the look and the signal.
    }
  }
  for (const dir of dirs) {
    // The schedulers first, so that none starts a session meanwhile.
    tell(Number(asMap(await readJson(join(dir, '.scheduler', 'state.json')))['pid']), 'SIGTERM', `the scheduler of ${dir}`)
  }
  for (const dir of dirs) {
    const locks = join(dir, '.agent-runner', locksIn)
    for (const name of (await readdir(locks).catch((): string[] => [])).filter(name => name.endsWith('.lock'))) {
      tell(Number((await readFile(join(locks, name), 'utf8').catch(() => '')).trim()), 'SIGUSR2', `session ${name.slice(0, -'.lock'.length)}`)
    }
  }
  if (told.size === 0) return
  const sessions = [...told.values()].filter(what => what.startsWith('session')).length
  if (sessions > 0) deps.log?.(`◆ ${sessions === 1 ? 'a session pauses' : `${sessions} sessions pause`} while OpenAgent's files are updated, then ${sessions === 1 ? 'goes' : 'go'} on`)
  const deadline = Date.now() + (deps.waitMs ?? PAUSE_WAIT_MS)
  while ([...told.keys()].some(isAlive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, deps.everyMs ?? 250))
  for (const [pid, what] of told) if (isAlive(pid)) deps.log?.(`[openagent] ${what} did not stop for the update of OpenAgent's files (pid ${pid}): what it writes from here on is not read`)
}

// The files.

type Json = Record<string, unknown>
const asMap = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const asList = (value: unknown): Json[] => (Array.isArray(value) ? value.map(asMap) : [])

/** `map` with the keys `names` names called by their new names, in their places. */
const renamed = (map: Json, names: Readonly<Record<string, string>>): Json => Object.fromEntries(Object.entries(map).map(([key, value]) => [Object.hasOwn(names, key) ? names[key]! : key, value]))

/** `map` with what is under `key` changed, where it is there. */
const within = (map: Json, key: string, change: (value: unknown) => unknown): Json => (Object.hasOwn(map, key) ? { ...map, [key]: change(map[key]) } : map)

async function readJson(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8').catch(() => undefined)
  try {
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Convert the JSON file at `path`, when there is one and it says an old name. */
async function convertJson(path: string, convert: (value: Json) => Json): Promise<void> {
  const before = await readFile(path, 'utf8').catch(() => undefined)
  const value = await readJson(path)
  if (before === undefined || typeof value !== 'object' || value === null || Array.isArray(value)) return
  const after = convert(value as Json)
  if (JSON.stringify(after) === JSON.stringify(value)) return
  await writeAs(path, `${JSON.stringify(after, null, 2)}\n`)
}

/** Write the file at `path` anew, with its permissions and its dates: what was done when is read off them. */
async function writeAs(path: string, text: string): Promise<void> {
  const { atime, mtime, mode } = await stat(path)
  // One kept elsewhere and linked to from here (dotfiles) is written where it is: the link stays.
  await writeFileWhole(await realpath(path), text, mode & 0o777)
  await utimes(path, atime, mtime)
}

/** How a migration converts a session's card, and one line of its log or of its inbox: as it is, unless it says an old name. */
interface RecordNames {
  card: (value: Json) => Json
  line: (line: string) => string
}

/** Convert the cards and the logs of sessions in `dir`, and the lines that wait for a session. */
async function convertRecords(dir: string, names: RecordNames): Promise<void> {
  for (const name of await readdir(dir).catch((): string[] => [])) {
    const path = join(dir, name)
    if (name.endsWith('.json')) await convertJson(path, names.card)
    else if (name.endsWith('.jsonl')) {
      const text = await readFile(path, 'utf8').catch(() => '')
      const after = text.split('\n').map(names.line).join('\n')
      if (after !== text) await writeAs(path, after)
    }
  }
}

const CODING_AGENT_SESSION = { sessionId: 'codingAgentSessionId', sessionLink: 'codingAgentSessionLink', sessionCost: 'codingAgentSessionCost' }

/** #3454's. In a card, the coding agent's own session is under `caller`. */
const SESSION_NAMES: RecordNames = { card: value => within(value, 'caller', caller => renamed(asMap(caller), CODING_AGENT_SESSION)), line: sessionNamesLine }

function sessionNamesLine(line: string): string {
  if (!/"sessionId"|"sessionLink"|"row"|scheduled-agents/.test(line)) return line
  let value: Json
  try {
    value = asMap(JSON.parse(line))
  } catch {
    return line
  }
  const by = (who: unknown): unknown => (asMap(who)['openagent'] === 'scheduler' ? renamed(asMap(who), { row: 'automation' }) : who)
  const ofScheduler = within(within(value, 'by', by), 'attachedParts', parts => (Array.isArray(parts) ? asList(parts).map(part => within(part, 'plugin', packageName)) : parts))
  if (value['kind'] === 'session') return JSON.stringify({ ...renamed(ofScheduler, CODING_AGENT_SESSION), kind: 'coding-agent-session' })
  return JSON.stringify(value['kind'] === 'result' ? renamed(ofScheduler, CODING_AGENT_SESSION) : ofScheduler)
}

const AGENT_PROVIDER_SESSION = { codingAgentSessionId: 'agentProviderSessionId', codingAgentSessionLink: 'agentProviderSessionLink', codingAgentSessionCost: 'agentProviderSessionCost' }

/** #3481's: "coding agent" is "agent provider". */
const AGENT_PROVIDER_NAMES: RecordNames = { card: value => within(value, 'caller', caller => renamed(asMap(caller), AGENT_PROVIDER_SESSION)), line: agentProviderLine }

function agentProviderLine(line: string): string {
  if (!line.includes('"codingAgentSession')) return line
  let value: Json
  try {
    value = asMap(JSON.parse(line))
  } catch {
    return line
  }
  // Only these two say it as a name. Any other line has it in a text: what an agent read or wrote.
  if (value['kind'] === 'coding-agent-session') return JSON.stringify({ ...renamed(value, AGENT_PROVIDER_SESSION), kind: 'agent-provider-session' })
  return value['kind'] === 'result' ? JSON.stringify(renamed(value, AGENT_PROVIDER_SESSION)) : line
}

const packageName = (name: unknown): unknown => (name === '@openagt/scheduled-agents' ? '@openagt/automations' : name)

/** The scheduler's state: what its last tick decided and read. */
function schedulerState(state: Json): Json {
  const names = { command: 'automation', run: 'session', onThisMachine: 'onThisComputer' }
  const each = (list: unknown): Json[] => asList(list).map(one => renamed(one, names))
  return within(state, 'lastTick', tick => within(within(asMap(tick), 'decisions', each), 'schedule', each))
}

/** What the check for replies on GitHub keeps: which session has what, wherever in the file it says so. */
function replyCheck(kept: Json): Json {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (typeof value !== 'object' || value === null) return value
    return renamed(Object.fromEntries(Object.entries(value).map(([key, one]) => [key, walk(one)])), { run: 'session' })
  }
  return walk(kept) as Json
}

/** The settings, by their key: a module's name, then the setting's; then, for a teammate's of one kept per person, `@` and their username. */
const settings = (kept: Json): Json =>
  Object.fromEntries(Object.entries(kept).map(([key, value]) => [key.replace(/^scheduled-agents\.commands$/, 'automations.picks').replace(/^agent-driver\.name-runs(?=@|$)/, 'sessions.name-sessions'), value]))

/** A person's preferences: the sessions they pinned, and the cards they arranged on the Overview. */
const preferences = (kept: Json): Json =>
  within(kept, 'preferences', all =>
    within(renamed(asMap(all), { pinnedRuns: 'pinnedSessions' }), 'overviewLayouts', layouts =>
      Object.fromEntries(Object.entries(asMap(layouts)).map(([project, cards]) => [project, asList(cards).map(one => within(one, 'id', id => (typeof id === 'string' ? id.replace(/^(@openagt\/)?scheduled-agents\//, '$1automations/') : id)))])),
    ),
  )

/** The GitHub accounts' picks: which one sessions use. */
const githubAccounts = (kept: Json): Json => renamed(kept, { runs: 'forSessions' })

/** The branches a session made beside its own copy, marked with its id in the repository's config. */
async function convertBranchMarks(dir: string, git: GitRunner): Promise<void> {
  if ((await stat(join(dir, '.git')).catch(() => undefined)) === undefined) return
  const marked = await git(['config', '--local', '--get-regexp', '^branch\\..*\\.openagent-run$'], dir).catch(() => '')
  for (const line of marked.split('\n').filter(Boolean)) {
    const [key = '', id = ''] = line.split(' ')
    await git(['config', '--local', key.replace(/-run$/, '-session'), id], dir)
    await git(['config', '--local', '--unset-all', key], dir)
  }
}
