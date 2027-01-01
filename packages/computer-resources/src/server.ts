import type { ProjectRef } from '@openagt/plugins'
import { sessionName, sessionsOf } from '@openagt/sessions'
import { read, type RpcComputerHost } from '@openagt/ui/rpc'
import { daysOf, type Day } from './days.js'
import { diskReader, type Disk } from './disk.js'
import { verdictOf, type Verdict } from './enough.js'
import { gpuReader, type Gpu } from './gpu.js'
import { readEarlier } from './history.js'
import { KEPT_MS, type Look } from './last-hour.js'
import { monitor } from './lifecycle.js'

// computer-resources' server part (`@openagt/ui/rpc`): what its card and its page read, in no project, since they are about the computer.

export type { Day, Disk, Gpu, Verdict }

/** A point of the graphs: what the looks of half a minute found, on average. */
export interface Point {
  /** When, in ms since the epoch. */
  at: number
  /** How many CPUs the agents kept busy, and everything else; and how many more tasks waited for one. */
  agents: number
  other: number
  waiting: number
  /** The memory the agents held, and everything else, in bytes. */
  agentsMemory: number
  otherMemory: number
}

/** A session, and what it uses now: its share of the CPUs, 0 to 1, and its memory in bytes. */
export interface SessionUse {
  id: string
  /** The project it is in; none for a session with no project. */
  projectId?: string
  projectName?: string
  name: string
  cpu: number
  memory: number
}

/** What the card shows. */
export interface Now {
  cpus: number
  memory: number
  /** The last hour, oldest first; the last point is now. */
  points: Point[]
  /** Whether it is known which processes are the agents': only on Linux. */
  agentsKnown: boolean
  /** The sessions using the most, first the one using the most. */
  sessions: SessionUse[]
  /** The others together. */
  more: { sessions: number; cpu: number; memory: number }
  gpu?: Gpu
  disk?: Disk
  verdict: Verdict
}

/** What the page of past months shows. */
export interface Past {
  cpus: number
  memory: number
  agentsKnown: boolean
  days: Day[]
  verdict: Verdict
}

/** Whether it is known which processes are the agents'. */
const AGENTS_KNOWN = process.platform === 'linux'

/** How many sessions the card names. */
const NAMED = 3
/** The looks of a point: half a minute of them. */
const POINT_MS = 30_000

const gpu = gpuReader()
const disk = diskReader()

/** The looks as the graphs' points; the last is the last look alone, as the figures beside the graph are. */
export function pointsOf(looks: readonly Look[]): Point[] {
  const groups = new Map<number, Look[]>()
  for (const look of looks.slice(0, -1)) {
    const slot = Math.floor(look.at / POINT_MS)
    groups.set(slot, [...(groups.get(slot) ?? []), look])
  }
  return [...groups.values(), ...looks.slice(-1).map(look => [look])].map(group => {
    const mean = (of: (look: Look) => number): number => group.reduce((sum, look) => sum + of(look), 0) / group.length
    const short = (value: number): number => Math.round(value * 100) / 100
    return {
      at: group.at(-1)!.at,
      agents: short(mean(look => look.agents * look.cpus)),
      other: short(mean(look => look.other * look.cpus)),
      waiting: short(mean(look => Math.max(0, look.runnable - look.cpus))),
      agentsMemory: Math.round(mean(look => look.agentsMemory)),
      otherMemory: Math.round(mean(look => look.memory.used - look.agentsMemory)),
    }
  })
}

/** The sessions `ids` of the projects the caller sees, and of no project, by their id: their name and where they are. */
async function named(host: RpcComputerHost, ids: string[]): Promise<Map<string, Pick<SessionUse, 'name' | 'projectId' | 'projectName'>>> {
  const sessions = sessionsOf(host.plugins)
  const in_ = async (project: ProjectRef | undefined) =>
    (await sessions.list(project, { ids }).catch(() => [])).map(session => [session.id, { name: sessionName(session) ?? 'A session', ...(project ? { projectId: project.id, projectName: project.name } : {}) }] as const)
  return new Map((await Promise.all([...(await host.projects()), undefined].map(in_))).flat())
}

/** What the card shows now; null until the first look. */
export const now = read(async (host: RpcComputerHost, _input: object): Promise<Now | null> => {
  const measured = monitor()
  const looks = (measured?.looks ?? []).filter(look => Date.now() - look.at < KEPT_MS)
  const last = looks.at(-1)
  if (measured === undefined || last === undefined) return null
  const using = [...measured.sessions].map(([id, use]) => ({ id, ...use })).sort((a, b) => b.cpu - a.cpu || b.memory - a.memory)
  const [names, hours, itsGpu, itsDisk] = await Promise.all([named(host, using.map(({ id }) => id)), measured.hours(), gpu(), disk()])
  const shown = using.flatMap(use => (names.has(use.id) ? [{ ...use, ...names.get(use.id)! }] : [])).slice(0, NAMED)
  // One the caller does not see, or that another OpenAgent on this computer started, is only counted.
  const rest = using.filter(use => !shown.some(one => one.id === use.id))
  return {
    cpus: last.cpus,
    memory: last.memory.total,
    points: pointsOf(looks),
    agentsKnown: AGENTS_KNOWN,
    sessions: shown,
    more: { sessions: rest.length, cpu: rest.reduce((sum, use) => sum + use.cpu, 0), memory: rest.reduce((sum, use) => sum + use.memory, 0) },
    ...(itsGpu ? { gpu: itsGpu } : {}),
    ...(itsDisk ? { disk: itsDisk } : {}),
    verdict: verdictOf(hours, Date.now()),
  }
})

/** What the page shows; null until the first look. */
export const past = read(async (_host: RpcComputerHost, _input: object): Promise<Past | null> => {
  const measured = monitor()
  const last = measured?.looks.at(-1)
  if (measured === undefined || last === undefined) return null
  const [hours, earlier] = await Promise.all([measured.hours(), readEarlier()])
  return { cpus: last.cpus, memory: last.memory.total, agentsKnown: AGENTS_KNOWN, days: daysOf(hours, earlier ?? {}, Date.now()), verdict: verdictOf(hours, Date.now()) }
})
