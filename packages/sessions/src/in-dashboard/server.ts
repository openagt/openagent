import { act, openFolder, read, type OpenResult, type OpenTarget, type RpcComputerHost, type RpcHost } from '@openagt/ui/rpc'
import { buildActivity, type ActivityRead } from './activity.js'
import { atWorkHere, type ActiveSession } from './at-work.js'
import { sessionsHere, type ModuleSession, type ModuleSessionsWanted } from './module-sessions.js'
import { callerEnv } from '@openagt/team'
import { sessionsHome } from '@openagt/local-data'
import { projectSessions, sessionsOf } from '../engine/sessions-of.js'
import { metaOf, type SessionMeta } from '../rows/row.js'
import { sessionRow } from '../rows/rows.js'
import { NAME_SESSIONS } from '../name-sessions.js'
import { defaultFirst } from '../profile-agent.js'
import { agentProviders } from '../agents.js'
import { modelsAccountOf, modelsOf, type AgentModels, type ModelsAccount } from '../models.js'
import { othersAccounts, readAccounts, type OthersAccount } from '../accounts/accounts.js'
import { accountRotation } from '../accounts/answer.js'
import { addingAll, listing } from '../accounts/reads.js'
import { takeReading, usageNow } from '../accounts/usage.js'
import { loginWiring } from '../accounts/wiring.js'
import { readPersonal } from '../engine/config.js'
import { limitStopOf, type LimitStop } from '../engine/limit-stop.js'
import { agentDefaults } from '../starts-on.js'
import { scanProcesses, type SeenProcess } from '../leftovers.js'
import { leftRunning as leftRunningHere, stopLeft, type LeftRead, type LeftSession, type SessionPlace } from '../engine/left-running.js'
import { isSessionId } from '../record.js'
import type { ProfileOptions } from '../profiles.js'
import type { SessionOptions } from '../session-options.js'
import type { CallDetail, LogWindow } from '../log/log-window.js'
import type { AgentDefaults } from '../in-force.js'
import { ROOM_AGAIN_PROMPT } from '../browser.js'
import { deleteSession, messageSession, renameSession, sendMessageNow, stopSession, stopSessionTask, withdrawMessage, type Done, type SessionMessage } from './acts.js'
import { readDocs, type WorkspaceDoc } from './docs.js'
import type { SessionDoing } from './log/doing.js'
import { doingNow, logBatch, logEnd, menuFactsOf, printedBy, textKept, workFolder, type SessionMenuFacts } from './log/reads.js'
import { projectFiles } from './project-files.js'
import { profileStart, projectRemote, startCheck as startCheckHere, startPlace, startSession, type ProjectRemote, type SessionStart, type SessionStarted, type StartPlace } from './start.js'
import type { PublishPick } from './publish-levels.js'
import { IMAGE_CALL_INPUT } from './image-address.js'
import { keepImage as keepImageHere, type AgentCalls, type LoginProvider } from '@openagt/agent-driver'
import { lowDisks, type LowDisk } from './disk.js'
import { copiesSize } from '../folder/copies-size.js'
import { agentStates, installAgent, type AgentState } from './setup.js'
import { updatesHere, type AgentUpdate, type AgentUpdateResult } from './updates.js'

// sessions' server part (`@openagt/ui/rpc`). In a project, or in the sessions with none: what its
// pages do to a session (start, message, stop, delete: `start.ts`, `acts.ts`), what they read of one
// (its log, its folder, what it is doing: `log/reads.ts`; its log as it is written is a stream of its
// own, `events-route.ts`), and whether one was stopped by its usage limit. In no project, since what it reads is this computer's: the agent providers
// with their models, the accounts each agent's sessions take (read and changed as the
// `account-rotation` command does it for an agent), how full the account is against its
// boundary, what each agent needs to run here, and its newer versions; the images a message box keeps
// for its message; what sessions left running here, and a disk almost full (#2608).

export type { Done, ProjectRemote, SessionMessage, SessionStart, SessionStarted, StartPlace }
export type { SessionDoing, AgentState, AgentUpdate, AgentUpdateResult, LowDisk, SessionMenuFacts, WorkspaceDoc }

/** An agent provider, as every page that shows or offers one names it: what it says of itself, and its models, or why it lists none. */
export interface AgentOffered {
  id: string
  label: string
  /** Its mark, as SVG markup in the text's colour. */
  logo?: string
  /** Its accounts' list, where it has one: `claude`, `codex`. */
  list?: string
  models: AgentModels
  /** Its sessions hold their model's full window: no cap is picked for them. */
  fullWindowOnly?: true
  /** How its tool calls read in the chat. */
  calls?: AgentCalls
  /** The account its models were asked on, where it has a list of them: a model it does not offer says whose plan leaves it out. */
  account?: ModelsAccount
}

/**
 * The agent providers of the distribution, in its order, each with the models it offers on the
 * account a session takes first, and that account (#2523): for `driver`, the one picked for the
 * session, `account`; on a computer shared by a team, one of the caller's.
 */
export const agents = read(async (host: RpcComputerHost, input: { driver?: string; account?: string }): Promise<AgentOffered[]> =>
  Promise.all(
    (await agentProviders(host.plugins)).map(async agent => {
      const on = { ...(host.caller ? { caller: host.caller } : {}), ...(agent.id === input?.driver && typeof input.account === 'string' ? { account: input.account } : {}) }
      const [models, account] = await Promise.all([modelsOf(agent, on), agent.accounts ? modelsAccountOf(agent.accounts, on) : undefined])
      return {
        id: agent.id,
        label: agent.label,
        ...(agent.logo !== undefined ? { logo: agent.logo } : {}),
        ...(agent.accounts ? { list: agent.accounts.list } : {}),
        models,
        ...(agent.fullWindowOnly ? { fullWindowOnly: true as const } : {}),
        ...(agent.calls !== undefined ? { calls: agent.calls } : {}),
        ...(account ? { account } : {}),
      }
    }),
  ),
)

/**
 * What each agent provider runs where nothing is picked, by its id, in the project `projectId` or in
 * none: what its settings name, else what it recommends (`starts-on.ts`), as a start reads it: `defaults`.
 */
export const defaults = read(async (host: RpcComputerHost, input: { projectId?: string }): Promise<Record<string, AgentDefaults>> => {
  const project = typeof input?.projectId === 'string' ? (await host.projects()).find(one => one.id === input.projectId) : undefined
  const cwd = project?.dir ?? sessionsHome()
  const personal = await readPersonal(cwd, () => {})
  return Object.fromEntries(await Promise.all((await agentProviders(host.plugins)).map(async agent => [agent.id, await agentDefaults(agent, { cwd, personal })] as const)))
})

/** Whether each session started on this computer is named by a small model: `naming`. */
export const naming = read((host: RpcComputerHost, _input: object): Promise<boolean> => host.settings.get(NAME_SESSIONS))

/** Name each session started on this computer, or not: `setNaming`. */
export const setNaming = act(async (host: RpcComputerHost, input: { on: boolean }): Promise<boolean> => {
  await host.settings.set(NAME_SESSIONS, input.on === true)
  return input.on === true
})

/** Each list's accounts in the order sessions try them, the Default profile's first, never a login, and the lists whose agent is not installed: `list`. */
export const list = read(async (host: RpcComputerHost, _input: object) => listing(wiringFor(host), await defaultFirst(host.settings, await agentProviders(host.plugins))))

/** For an owner of a team, the accounts that only other people's sessions use, by their list: `others`. */
export const others = read(async (host: RpcComputerHost, _input: object): Promise<Record<string, OthersAccount[]>> => {
  const wiring = wiringFor(host)
  return Object.fromEntries((await wiring.logins()).map(({ list }) => [list, othersAccounts(readAccounts(wiring.path(list)), host.caller)]))
})

/** How full each account is: the last reading at once, a new one taken behind it (`usageNow`), with `reading` while it is: `usage`. */
export const usage = read((host: RpcComputerHost, _input: object) => usageNow(wiringFor(host), callerKey(host)))

/** Check again, now, whether each account a limit keeps out is still at it: one with room again is freed. How full each is, as `usage` says it: `recheck`. */
export const recheck = act((host: RpcComputerHost, _input: object) => takeReading(wiringFor(host), callerKey(host), true))

/** Whose readings a call's are: on a computer shared by a team, the caller's. */
function callerKey(host: RpcComputerHost): string {
  return JSON.stringify(host.caller ?? null)
}

/** The environment of the caller, on a computer shared by a team: what is listed and changed in it is theirs. */
function envFor(host: RpcComputerHost): NodeJS.ProcessEnv {
  return { ...process.env, ...callerEnv(host.caller) }
}

/** The logins as the caller has them: on a computer shared by a team, theirs and the shared ones. */
function wiringFor(host: RpcComputerHost) {
  return loginWiring(host.plugins, envFor(host))
}

/** The commands of `account-rotation` that a press on the accounts card runs. */
const ACCOUNT_CHANGES = new Set(['add', 'add-code', 'add-cancel', 'remove', 'sign-out', 'rename', 'share'])

/** Change the accounts as `account-rotation` does, such as `['rename', 'claude', 'work', 'home']`; `code` is the sign-in's, which `add-code` hands over: `changeAccounts`. */
export const changeAccounts = act(async (host: RpcComputerHost, input: { args: string[]; code?: string }): Promise<unknown> => {
  if (!Array.isArray(input?.args) || !input.args.every(arg => typeof arg === 'string') || !ACCOUNT_CHANGES.has(input.args[0] ?? '')) throw new Error('No such change of the accounts.')
  const answer = await accountRotation(input.args, { plugins: { ...host.plugins, settings: host.settings }, env: envFor(host), ...(typeof input.code === 'string' ? { input: input.code } : {}) })
  if (!answer.ok) throw new Error(answer.error)
  return answer.output
})

/** How adding stands for each list, where to sign in and why the last one did not go through: `adding`. */
export const adding = read((host: RpcComputerHost, _input: object) => addingAll(loginWiring(host.plugins)))

/** Whether each agent provider can run here, and what a press does about what is missing: `states`. */
export const states = read((host: RpcComputerHost, _input: object): Promise<AgentState[]> => agentStates(host.plugins))

/** The providers an account of `list` can be signed in to, for one whose account holds a login at each of several; kept for this process's life, as they change with a new version of the agent alone: `providers`. */
export const providers = read(async (host: RpcComputerHost, { list }: { list: string }): Promise<LoginProvider[]> => {
  const wiring = wiringFor(host)
  const logins = (await wiring.logins()).find(one => one.list === list)
  if (!logins?.providers) throw new Error('No such list of accounts.')
  const known = (providerLists[list] ??= logins.providers.list(wiring.env))
  known.catch(() => delete providerLists[list])
  return known
})
const providerLists: Record<string, Promise<LoginProvider[]>> = {}

/** Install an agent provider's program, with the command its package declared: answered at once, followed in `states`. */
export const install = act((host: RpcComputerHost, input: { agent: string }) => installAgent(host.plugins, String(input.agent)))

/** The agent providers on this computer, each with its version and whether a newer one is out: `updates`. */
export const updates = read((host: RpcComputerHost, _input: object): Promise<AgentUpdate[]> => updatesHere(host.plugins).read())

/** Update an agent provider on this computer, by its own `update` command: `update`. */
export const update = act((host: RpcComputerHost, input: { agent: string }): Promise<AgentUpdateResult> => updatesHere(host.plugins).update(String(input.agent)))

/**
 * Keep an image dropped or pasted into a message box on this computer (`images.ts`), its bytes sent
 * as base64: the name a message names it by, or why it was not kept: `keepImage`.
 */
export const keepImage = act(async (_host: RpcComputerHost, input: { type: string; data: string }): Promise<{ ok: true; name: string } | { ok: false; error: string }> => {
  if (typeof input?.type !== 'string' || typeof input.data !== 'string' || !BASE64.test(input.data)) return { ok: false, error: 'An image is sent as its kind and its bytes in base64.' }
  return keepImageHere(input.type, Buffer.from(input.data, 'base64'))
}, { maxInput: IMAGE_CALL_INPUT })

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** The most a call that carries a person's words takes, as JSON: a prompt may have a whole log pasted in it. */
const WORDS_CALL_INPUT = 5 * 1024 * 1024

/** Start a session on the picks made for it: its id, or why there is none: `start`. */
export const start = act((host: RpcHost, input: SessionStart): Promise<SessionStarted> => startSession(sessionsOf(host.plugins), host, input), { maxInput: WORDS_CALL_INPUT })

/** What would stop a session on these picks, asked before its start: `startCheck`. */
export const startCheck = read((host: RpcHost, input: { options?: SessionOptions }) => startCheckHere(sessionsOf(host.plugins), host, input))

/** Where a session on these picks would work, or null where there is nothing to say of it: `worksIn`. */
export const worksIn = read((host: RpcHost, input: { options?: SessionOptions; publish?: PublishPick }): Promise<StartPlace | null> => startPlace(sessionsOf(host.plugins), host, input))

/** What a session on the profile `profile` starts with, Default where none is named: what its box shows as picked where the session picks nothing: `profileDefaults`. */
export const profileDefaults = read((host: RpcComputerHost, input: { profile?: string }): Promise<ProfileOptions> => profileStart(host, typeof input.profile === 'string' ? input.profile : undefined))

/** Where the project's sessions can publish their work: `remote`. */
export const remote = read((host: RpcHost, _input: object): Promise<ProjectRemote> => projectRemote(host.root))

/** Say something to a session, which goes on with it: `message`. */
export const message = act((host: RpcHost, input: SessionMessage): Promise<Done> => messageSession(sessionsOf(host.plugins), host, input), { maxInput: WORDS_CALL_INPUT })

/** Take back a message a session has not read yet: `withdraw`. */
export const withdraw = act((host: RpcHost, input: { sessionId: string; id: string }): Promise<Done> => withdrawMessage(sessionsOf(host.plugins), host, input))

/** Have a session read a message at its next step, or with no `id` every one it was handed: `sendNow`. */
export const sendNow = act((host: RpcHost, input: { sessionId: string; id?: string }): Promise<Done> => sendMessageNow(sessionsOf(host.plugins), host, input))

/** Stop a session where it is; a message goes on with it: `stop`. */
export const stop = act((host: RpcHost, input: { sessionId: string }): Promise<Done> => stopSession(sessionsOf(host.plugins), host, input.sessionId))

/** Stop one task of a session, which goes on without it: `stopTask`. */
export const stopTask = act((host: RpcHost, input: { sessionId: string; task: string }): Promise<Done> => stopSessionTask(sessionsOf(host.plugins), host, input))

/** Give a session the name a person calls it by: `rename`. */
export const rename = act((host: RpcHost, input: { sessionId: string; name: string }): Promise<Done> => renameSession(sessionsOf(host.plugins), host, input))

/** Delete a session that is not working, its record and its copy with it: `remove`. */
export const remove = act((host: RpcHost, input: { sessionId: string }): Promise<Done> => deleteSession(sessionsOf(host.plugins), host, input.sessionId))

/** A session as its page shows it, the same as its row in a list; null for one that is not there: `session`. */
export const session = read(async (host: RpcHost, input: { sessionId: string }): Promise<SessionMeta | null> => (await sessionRow(host, await host.project(), input.sessionId)) ?? null)

export type { ActivityRead } from './activity.js'
export type { ActiveSession } from './at-work.js'
export type { ModuleSession } from './module-sessions.js'

/** The sessions of the project, or the ones with no project, for a module that shows some of them, all or the ones it names: `listed`. */
export const listed = read((host: RpcHost, input: ModuleSessionsWanted): Promise<ModuleSession[]> => sessionsHere(host, Array.isArray(input.ids) ? { ids: input.ids } : {}))

/** What started or ended lately in every project: `activity`. */
export const activity = read(async (host: RpcComputerHost, _input: object): Promise<ActivityRead> => buildActivity(await host.projects().catch(() => []), { readSessions: async project => (await sessionsOf(host.plugins).list(project)).map(metaOf) }))

/** The sessions at work on this computer, in every project and in none, the most recently updated first: `atWork`. */
export const atWork = read((host: RpcComputerHost, _input: object): Promise<ActiveSession[]> => atWorkHere(host))

/** The end of a session's log, as its page opens on it: `log`. */
export const log = read((host: RpcHost, input: { sessionId: string }): Promise<LogWindow> => logEnd(sessionsOf(host.plugins), host, input.sessionId))

/** The batch of a session's log before the place `before` in it, as its page is scrolled up: `logBefore`. */
export const logBefore = read((host: RpcHost, input: { sessionId: string; before: number; upTo?: number }): Promise<LogWindow> => logBatch(sessionsOf(host.plugins), host, input))

/** What one call of a session printed, read as its row is opened: `callDetail`. */
export const callDetail = read((host: RpcHost, input: { sessionId: string; callId: string }): Promise<CallDetail> => printedBy(sessionsOf(host.plugins), host, input))

/** A text a session's log only names (a skill's SKILL.md), as it was for the session: `kept`. */
export const kept = read((host: RpcHost, input: { sessionId: string; name: string }): Promise<string | null> => textKept(sessionsOf(host.plugins), host, input))

/** What each of these sessions is doing now, by id: `doing`. */
export const doing = read((host: RpcHost, input: { sessionIds: string[] }): Promise<Record<string, SessionDoing>> => doingNow(sessionsOf(host.plugins), host, input.sessionIds))

/** What a session's menu says of it beyond its row in a list: `menuFacts`. */
export const menuFacts = read((host: RpcHost, input: { sessionId: string }): Promise<SessionMenuFacts | null> => menuFactsOf(sessionsOf(host.plugins), host, input.sessionId))

/** The folder a session's work is in while it is there, or null: `folder`. */
export const folder = read(async (host: RpcHost, input: { sessionId: string }): Promise<string | null> => (await workFolder(sessionsOf(host.plugins), host, input.sessionId)) ?? null)

/**
 * Open the folder a session works in, in the file manager or the caller's editor (#798): what the agent is doing is
 * there, not in the project's folder, which is opened once the session's own is gone.
 */
export const open = act(async (host: RpcHost, input: { sessionId: string; target: OpenTarget }): Promise<OpenResult> =>
  openFolder((await workFolder(sessionsOf(host.plugins), host, input.sessionId)) ?? host.root, input.target === 'editor' ? 'editor' : 'files'))

/** The plan and backlog documents at the root of the project: `docs`. */
export const docs = read((host: RpcHost, _input: object): Promise<WorkspaceDoc[]> => readDocs(host.root))

/** The files a message box's `#` offers: those git sees where the session `sessionId` works, or in the project with none: `files`. */
export const files = read(async (host: RpcHost, input: { sessionId?: string }): Promise<string[]> =>
  projectFiles((input.sessionId !== undefined ? await workFolder(sessionsOf(host.plugins), host, input.sessionId) : undefined) ?? host.root),
)

/** Whether the session `sessionId` of the project was stopped by its agent provider's usage limit, when the limit resets, and the account with room now: `limitStop`. */
export const limitStop = read(async (host: RpcHost, input: { sessionId: string }): Promise<LimitStop | null> => {
  if (typeof input?.sessionId !== 'string' || !isSessionId(input.sessionId)) return null
  return (await limitStopOf(host.plugins, host.root, input.sessionId, host.caller ? { caller: host.caller } : {})) ?? null
})

/** The sessions told here to go on after a limit, by id, with when. */
const toldToGoOn = new Map<string, number>()

/** How long a session just told is taken to be starting, not working yet: a second press, here or in another tab, tells it nothing more. */
const GO_ON_STARTING_MS = 30_000

/** Have a session its usage limit stopped go on from where it stopped, once there is room: `goOn`. */
export const goOn = act(async (host: RpcHost, input: { sessionId: string }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (typeof input?.sessionId !== 'string' || !isSessionId(input.sessionId)) return { ok: false, error: 'No such session.' }
  try {
    // It went on already, pressed in another tab say.
    if (!(await limitStopOf(host.plugins, host.root, input.sessionId))) return { ok: true }
    const [session] = await projectSessions(host).sessions({ ids: [input.sessionId] })
    const told = toldToGoOn.get(input.sessionId)
    if (told !== undefined && Date.now() - told < GO_ON_STARTING_MS && Date.parse(session?.promptedAt ?? '') < told) return { ok: true }
    toldToGoOn.set(input.sessionId, Date.now())
    await projectSessions(host).say(input.sessionId, { kind: 'message', text: ROOM_AGAIN_PROMPT })
    return { ok: true }
  } catch (err) {
    toldToGoOn.delete(input.sessionId)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

/** Where this computer's sessions are kept, as the caller sees them: each project's folder, and the sessions home for those with no project. */
async function sessionPlaces(host: RpcComputerHost): Promise<SessionPlace[]> {
  return [...(await host.projects()).map(project => ({ dir: project.dir, projectId: project.id })), { dir: sessionsHome() }]
}

/** How long one look at this computer's processes answers every read: the Overview and a session's page ask together. */
const SCAN_KEPT_MS = 3_000
let lastScan: { at: number; seen: Promise<SeenProcess[]> } | undefined

function recentScan(): Promise<SeenProcess[]> {
  if (lastScan === undefined || Date.now() - lastScan.at > SCAN_KEPT_MS) lastScan = { at: Date.now(), seen: scanProcesses() }
  return lastScan.seen
}

/**
 * What the sessions of this computer left running (#2608): each session's processes that live on
 * outside its session's own, and what its agent waits on in the background while it works, and the
 * sessions it could not read this time; with `sessionId`, that session's alone: `leftRunning`.
 */
export const leftRunning = read(async (host: RpcComputerHost, input: { sessionId?: string }): Promise<LeftRead> => {
  const only = typeof input?.sessionId === 'string' ? input.sessionId : undefined
  if (only !== undefined && !isSessionId(only)) return { sessions: [], unread: [] }
  return leftRunningHere(await sessionPlaces(host), only, { scan: recentScan })
})

/**
 * Stop what the session `sessionId` left running: the process named by its pid and start time, or
 * every one with neither. Only a process the session's mark still names is ever signalled: `stopLeftRunning`.
 */
export const stopLeftRunning = act(async (host: RpcComputerHost, input: { sessionId: string; pid?: number; startTicks?: number }): Promise<{ ok: true; stopped: number } | { ok: false; error: string }> => {
  if (typeof input?.sessionId !== 'string' || !isSessionId(input.sessionId)) return { ok: false, error: 'No such session.' }
  const named = Number.isInteger(input.pid) && Number.isInteger(input.startTicks)
  if ((input.pid !== undefined || input.startTicks !== undefined) && !named) return { ok: false, error: 'A process is named by its pid and its start time.' }
  try {
    const stopped = await stopLeft(await sessionPlaces(host), input.sessionId, named ? { pid: input.pid!, startTicks: input.startTicks! } : undefined)
    lastScan = undefined
    return stopped > 0 ? { ok: true, stopped } : { ok: false, error: 'It is no longer running.' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

/** The disks this computer's projects and sessions work on that are almost full, each with the space its projects' copies take: `lowDisk`. */
export const lowDisk = read(async (host: RpcComputerHost, _input: object): Promise<LowDisk[]> =>
  lowDisks([...(await host.projects()).map(project => ({ path: project.dir, name: project.name })), { path: sessionsHome() }], { copies: copiesSize }),
)
