import { act, read, type RpcComputerHost, type RpcHost } from '@openagt/hooks/rpc'
import { callerEnv, sessionsHome, NAME_RUNS, ROOM_AGAIN_PROMPT, type AgentPick } from '@openagt/hooks'
import { pickedAgent, saveAgentPick, type AgentPickInput } from './agent-picks.js'
import { codingAgents } from './agents.js'
import { IMAGE_CALL_INPUT } from './image-bounds.js'
import { keepImage as keepImageHere } from './images.js'
import { addingAll, listing } from './accounts/reads.js'
import { takeReading, usageNow } from './accounts/usage.js'
import { loginWiring } from './accounts/wiring.js'
import { readPersonal } from './engine/config.js'
import { limitStopOf, type LimitStop } from './engine/limit-stop.js'
import { agentDefaults, type AgentDefaults } from './in-force.js'
import { modelsAccountOf, modelsOf, type AgentModels, type ModelsAccount } from './models.js'
import { isRunId } from './record.js'
import { scanProcesses, type SeenProcess } from './leftovers.js'
import { lowDisks, type LowDisk } from './disk.js'
import { checkoutsOf } from '@openagt/projects'
import { leftRunning as leftRunningHere, stopLeft, type LeftRead, type LeftRun, type RunPlace } from './engine/left-running.js'
import { agentStates, installAgent, type AgentState } from './setup.js'
import { updatesHere, type AgentUpdate, type AgentUpdateResult } from './updates.js'

// agent-driver's server part (`@openagt/hooks/rpc`), called in no project, since what it reads is
// this computer's (but for a run its usage limit stopped, read in its project): the coding agents with their models, the picks made for every next run, the
// accounts each agent's runs take (what the command's reads answer: the accounts card changes them
// through the command, as an agent does), how full the account is against its boundary, what each
// agent needs to run here, and its newer versions; the images a message box keeps for its message;
// what sessions left running here, and a disk almost full (#2608).

export type { AgentPickInput, AgentDefaults, AgentModels, AgentState, AgentUpdate, AgentUpdateResult, LimitStop, LeftRead, LeftRun, LowDisk }

/** A coding agent as the controls under the message box offer it: what it says of itself, and its models, or why it lists none. */
export interface AgentOffered {
  id: string
  label: string
  /** Its mark, as SVG markup in the text's colour. */
  logo?: string
  /** Its accounts' list, where it has one: `claude`, `codex`. */
  list?: string
  models: AgentModels
  /** The account its models were asked on, where it has a list of them: a model it does not offer says whose plan leaves it out. */
  account?: ModelsAccount
}

/**
 * The coding agents of the distribution, in its order, each with the models it offers on the
 * account its runs take first, and that account: on a machine shared by a team, the one the caller
 * picked (#2523).
 */
export const agents = read(async (host: RpcComputerHost, _input: object): Promise<AgentOffered[]> =>
  Promise.all(
    (await codingAgents()).map(async agent => {
      const [models, account] = await Promise.all([modelsOf(agent, host.caller ? { caller: host.caller } : {}), agent.accounts ? modelsAccountOf(agent.accounts, host.caller) : undefined])
      return {
        id: agent.id,
        label: agent.label,
        ...(agent.logo !== undefined ? { logo: agent.logo } : {}),
        ...(agent.accounts ? { list: agent.accounts.list } : {}),
        models,
        ...(account ? { account } : {}),
      }
    }),
  ),
)

/**
 * The coding agent, model and effort a run started on this computer is on where its options name
 * no agent, as its start reads them (`withPicks` in `engine/host.ts`): its profile's (`profile`,
 * else the one picked for every next run) where that names an agent, else the one picked for every
 * next run here: `picked`.
 */
export const picked = read((host: RpcComputerHost, input: { profile?: string }): Promise<AgentPick> =>
  pickedAgent(host.settings, typeof input?.profile === 'string' ? input.profile : undefined),
)

/**
 * What each coding agent runs where nothing is picked, by its id, in the project `projectId` or in
 * none: what its settings name, else what it recommends (`in-force.ts`), as a start reads it: `defaults`.
 */
export const defaults = read(async (host: RpcComputerHost, input: { projectId?: string }): Promise<Record<string, AgentDefaults>> => {
  const project = typeof input?.projectId === 'string' ? (await host.projects()).find(one => one.id === input.projectId) : undefined
  const cwd = project?.dir ?? sessionsHome()
  const personal = await readPersonal(cwd, () => {})
  return Object.fromEntries(await Promise.all((await codingAgents()).map(async agent => [agent.id, await agentDefaults(agent, { cwd, personal })] as const)))
})

/** Pick the coding agent, model and effort every next run on this computer is on: `pick`. */
export const pick = act((host: RpcComputerHost, input: AgentPickInput): Promise<AgentPick> => saveAgentPick(host.settings, input))

/** Whether each run started on this computer is named by a small model: `naming`. */
export const naming = read((host: RpcComputerHost, _input: object): Promise<boolean> => host.settings.get(NAME_RUNS))

/** Name each run started on this computer, or not: `setNaming`. */
export const setNaming = act(async (host: RpcComputerHost, input: { on: boolean }): Promise<boolean> => {
  await host.settings.set(NAME_RUNS, input.on === true)
  return input.on === true
})

/** Each list's accounts in the order runs try them, never a login, and the lists whose agent is not installed: `list`. */
export const list = read((host: RpcComputerHost, _input: object) => listing(wiringFor(host)))

/** How full each account is: the last reading at once, a new one taken behind it (`usageNow`), with `reading` while it is: `usage`. */
export const usage = read((host: RpcComputerHost, _input: object) => usageNow(wiringFor(host), callerKey(host)))

/** Check again, now, whether each account a limit keeps out is still at it: one with room again is freed. How full each is, as `usage` says it: `recheck`. */
export const recheck = act((host: RpcComputerHost, _input: object) => takeReading(wiringFor(host), callerKey(host), true))

/** Whose readings a call's are: on a machine shared by a team, the caller's. */
function callerKey(host: RpcComputerHost): string {
  return JSON.stringify(host.caller ?? null)
}

/** The logins as the caller has them: on a machine shared by a team, theirs and the shared ones. */
function wiringFor(host: RpcComputerHost) {
  return loginWiring({ ...process.env, ...callerEnv(host.caller) })
}

/** How adding stands for each list, where to sign in and why the last one did not go through: `adding`. */
export const adding = read((_host: RpcComputerHost, _input: object) => addingAll(loginWiring()))

/** Whether each coding agent can run here, and what a press does about what is missing: `states`. */
export const states = read((_host: RpcComputerHost, _input: object): Promise<AgentState[]> => agentStates())

/** Install a coding agent's program, with the command its package declared: answered at once, followed in `states`. */
export const install = act((_host: RpcComputerHost, input: { agent: string }) => installAgent(String(input.agent)))

/** The coding agents on this computer, each with its version and whether a newer one is out: `updates`. */
export const updates = read((_host: RpcComputerHost, _input: object): Promise<AgentUpdate[]> => updatesHere().read())

/** Update a coding agent on this computer, by its own `update` command: `update`. */
export const update = act((_host: RpcComputerHost, input: { agent: string }): Promise<AgentUpdateResult> => updatesHere().update(String(input.agent)))

/**
 * Keep an image dropped or pasted into a message box on this computer (`images.ts`), its bytes sent
 * as base64: the name a message names it by, or why it was not kept: `keepImage`.
 */
export const keepImage = act(async (_host: RpcComputerHost, input: { type: string; data: string }): Promise<{ ok: true; name: string } | { ok: false; error: string }> => {
  if (typeof input?.type !== 'string' || typeof input.data !== 'string' || !BASE64.test(input.data)) return { ok: false, error: 'An image is sent as its kind and its bytes in base64.' }
  return keepImageHere(input.type, Buffer.from(input.data, 'base64'))
}, { maxInput: IMAGE_CALL_INPUT })

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Whether the run `agentId` of the project was stopped by its coding agent's usage limit, when the limit resets, and the account with room now: `limitStop`. */
export const limitStop = read(async (host: RpcHost, input: { agentId: string }): Promise<LimitStop | null> => {
  if (typeof input?.agentId !== 'string' || !isRunId(input.agentId)) return null
  return (await limitStopOf(host.root, input.agentId, host.caller ? { caller: host.caller } : {})) ?? null
})

/** Have a run its usage limit stopped go on from where it stopped, once there is room: `goOn`. */
export const goOn = act(async (host: RpcHost, input: { agentId: string }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (typeof input?.agentId !== 'string' || !isRunId(input.agentId)) return { ok: false, error: 'No such session.' }
  try {
    await host.say(input.agentId, { kind: 'message', text: ROOM_AGAIN_PROMPT })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

/** Where this computer's runs are kept, as the caller sees them: each project's folder, and the sessions home for those with no project. */
async function runPlaces(host: RpcComputerHost): Promise<RunPlace[]> {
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
 * outside its run's own, and what its agent waits on in the background while it works, and the
 * sessions it could not read this time; with `agentId`, that session's alone: `leftRunning`.
 */
export const leftRunning = read(async (host: RpcComputerHost, input: { agentId?: string }): Promise<LeftRead> => {
  const only = typeof input?.agentId === 'string' ? input.agentId : undefined
  if (only !== undefined && !isRunId(only)) return { runs: [], unread: [] }
  return leftRunningHere(await runPlaces(host), only, { scan: recentScan })
})

/**
 * Stop what the session `agentId` left running: the process named by its pid and start time, or
 * every one with neither. Only a process the session's mark still names is ever signalled: `stopLeftRunning`.
 */
export const stopLeftRunning = act(async (host: RpcComputerHost, input: { agentId: string; pid?: number; startTicks?: number }): Promise<{ ok: true; stopped: number } | { ok: false; error: string }> => {
  if (typeof input?.agentId !== 'string' || !isRunId(input.agentId)) return { ok: false, error: 'No such session.' }
  const named = Number.isInteger(input.pid) && Number.isInteger(input.startTicks)
  if ((input.pid !== undefined || input.startTicks !== undefined) && !named) return { ok: false, error: 'A process is named by its pid and its start time.' }
  try {
    const stopped = await stopLeft(await runPlaces(host), input.agentId, named ? { pid: input.pid!, startTicks: input.startTicks! } : undefined)
    lastScan = undefined
    return stopped > 0 ? { ok: true, stopped } : { ok: false, error: 'It is no longer running.' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

/** The disks this computer's projects and sessions work on that are almost full, each with the space its projects' checkouts take: `lowDisk`. */
export const lowDisk = read(async (host: RpcComputerHost, _input: object): Promise<LowDisk[]> =>
  lowDisks([...(await host.projects()).map(project => ({ path: project.dir, name: project.name })), { path: sessionsHome() }], { checkouts: checkoutsOf }),
)
