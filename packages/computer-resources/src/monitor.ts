import type { Store } from '@openagt/local-data'
import { readHours, saveHours, together, type Hour } from './history.js'
import { KEPT_MS, readLooks, saveLooks, type Look } from './last-hour.js'
import type { CpuLook, Computer } from './computer.js'
import type { Use } from './processes.js'

/** How often the tasks that have work to do are counted: their number jumps from one moment to the next. */
export const COUNT_EVERY_MS = 1_000
/** After how many counts everything is looked at: the CPUs, the memory, and what each session uses of them. */
export const COUNTS_A_LOOK = 5
/** The looks of a minute: each minute with an agent at work goes in the history. */
const LOOKS_A_MINUTE = 60_000 / (COUNT_EVERY_MS * COUNTS_A_LOOK)
/** How often what was measured is saved. */
const SAVE_EVERY_MINUTES = 5
/** Memory is short with more than this share of it used: what is left fits no build, and the computer stalls. */
const MEMORY_SHORT = 0.95

export interface MonitorDeps {
  computer: Computer
  /** What each session used since it was last asked ({@link processLooks}). */
  uses: () => Promise<Map<string, Use>>
  /** How many agents are at work now. */
  atWork: () => Promise<number>
  store?: Store
  now?: () => number
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

/** The record of one minute with `atOnce` agents at work, by its looks. */
export function minuteOf(looks: readonly Look[], atOnce: number): Hour {
  const last = looks.at(-1)!
  const cpuShort = mean(looks.map(look => look.runnable)) > last.cpus ? 1 : 0
  const memoryShort = mean(looks.map(look => look.memory.used / look.memory.total)) > MEMORY_SHORT ? 1 : 0
  return {
    at: `${new Date(last.at).toISOString().slice(0, 13)}:00:00.000Z`,
    minutes: 1,
    cpuShort,
    memoryShort,
    short: Math.max(cpuShort, memoryShort),
    agents: mean(looks.map(look => look.agents)),
    other: mean(looks.map(look => look.other)),
    atOnce,
  }
}

/** Measures this computer, count after count ({@link COUNT_EVERY_MS}): the looks of the last hour in memory, each minute with an agent at work in the history. */
export class Monitor {
  /** The looks of the last hour, oldest first, also those from before OpenAgent last started; none until the first look since. */
  looks: Look[] = []
  /** What each session used at the last look: its share of the CPUs, and its memory in bytes. */
  sessions = new Map<string, Use>()
  private counts: number[] = []
  private before: CpuLook | undefined
  private sinceMinute = 0
  private unsaved: Hour[] = []
  private readonly now: () => number

  constructor(private readonly deps: MonitorDeps) {
    this.now = deps.now ?? Date.now
  }

  /** One count, and the look or the minute it completes. */
  async count(): Promise<void> {
    const cpu = await this.deps.computer.cpu()
    if (this.before === undefined) {
      // The first of all: what the next look is told apart from.
      this.before = cpu
      await this.deps.uses()
      return
    }
    this.counts.push(cpu.runnable)
    if (this.counts.length >= COUNTS_A_LOOK) await this.look(cpu, this.before)
  }

  private async look(cpu: CpuLook, before: CpuLook): Promise<void> {
    const [memory, uses] = await Promise.all([this.deps.computer.memory(), this.deps.uses()])
    const passed = Math.max(1, cpu.total - before.total)
    const busy = Math.min(1, Math.max(0, (cpu.busy - before.busy) / passed))
    const sessions = new Map([...uses].map(([id, use]) => [id, { cpu: Math.min(1, use.cpu / passed), memory: use.memory }]))
    const all = [...sessions.values()]
    const agents = Math.min(busy, all.reduce((sum, use) => sum + use.cpu, 0))
    const kept = this.looks.length > 0 ? this.looks : await readLooks(this.deps.store)
    const at = this.now()
    this.sessions = sessions
    this.looks = [
      ...kept.filter(look => look.at < at && at - look.at < KEPT_MS),
      { at, agents, other: busy - agents, runnable: mean(this.counts), cpus: cpu.cpus, memory, agentsMemory: Math.min(memory.used, all.reduce((sum, use) => sum + use.memory, 0)) },
    ]
    this.counts = []
    this.before = cpu
    if (++this.sinceMinute >= LOOKS_A_MINUTE) await this.minute()
  }

  private async minute(): Promise<void> {
    const looks = this.looks.slice(-this.sinceMinute)
    this.sinceMinute = 0
    const atOnce = await this.deps.atWork()
    if (atOnce === 0) return
    const minute = minuteOf(looks, atOnce)
    const last = this.unsaved.at(-1)
    if (last?.at === minute.at) this.unsaved[this.unsaved.length - 1] = together(last, minute)
    else this.unsaved.push(minute)
    if (this.unsaved.reduce((sum, hour) => sum + hour.minutes, 0) >= SAVE_EVERY_MINUTES) await this.save()
  }

  /** Save what was measured since the last save; kept for the next one where it cannot be. */
  async save(): Promise<void> {
    const saving = this.unsaved
    this.unsaved = []
    await saveHours(saving, this.deps.store).catch((err: unknown) => {
      this.unsaved = [...saving, ...this.unsaved]
      throw err
    })
  }

  /** Save what only the memory has, as OpenAgent stops: what was measured since the last save, and the last hour. */
  async stop(): Promise<void> {
    await this.save()
    // Stopped before its first look, it has not read the looks kept: they stay.
    if (this.looks.length > 0) await saveLooks(this.looks, this.deps.store)
  }

  /** Every hour measured, also what is not saved yet. */
  async hours(): Promise<Hour[]> {
    const unsaved = [...this.unsaved]
    const hours = await readHours(this.deps.store)
    for (const hour of unsaved) {
      const at = hours.findIndex(kept => kept.at === hour.at)
      if (at < 0) hours.push(hour)
      else hours[at] = together(hours[at]!, hour)
    }
    return hours
  }
}
