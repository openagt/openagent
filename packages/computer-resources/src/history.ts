import { COMPUTER, localStore, type Store } from '@openagt/local-data'

/**
 * How much of the computer its agents used, kept in this computer's data: one record an hour with an agent at work, in a
 * file a month. An hour nobody worked in has none: whether the computer is powerful enough is about the time its agents
 * work, so an idle night does not hide a computer that is too slow by day.
 *
 * And how many agents were at work at once each day before this was measured, counted once from their logs (`earlier.ts`).
 */

/** An hour's record: its minutes with an agent at work, and what they were like. */
export interface Hour {
  /** The hour's start, ISO. */
  at: string
  /** How many of its minutes had an agent at work. */
  minutes: number
  /** Of those, the ones more tasks had work to do in than there are CPUs. */
  cpuShort: number
  /** Of those, the ones almost no memory was left in. */
  memoryShort: number
  /** Of those, the ones either was short in. */
  short: number
  /** The share of the CPUs the agents used on average in those minutes, and the share everything else did: 0 to 1. */
  agents: number
  other: number
  /** The most agents at work at once. */
  atOnce: number
}

const DIR = 'computer-resources'
const EARLIER = `${DIR}/earlier.json`
const monthFile = (at: string): string => `${DIR}/${at.slice(0, 7)}.json`

/** One record of two of the same hour. */
export function together(a: Hour, b: Hour): Hour {
  const minutes = a.minutes + b.minutes
  const mean = (x: number, y: number): number => (minutes === 0 ? 0 : Math.round(((x * a.minutes + y * b.minutes) / minutes) * 10_000) / 10_000)
  return {
    at: a.at,
    minutes,
    cpuShort: a.cpuShort + b.cpuShort,
    memoryShort: a.memoryShort + b.memoryShort,
    short: a.short + b.short,
    agents: mean(a.agents, b.agents),
    other: mean(a.other, b.other),
    atOnce: Math.max(a.atOnce, b.atOnce),
  }
}

/** The hours, each once, in their order. */
function merged(hours: readonly Hour[]): Hour[] {
  const byHour = new Map<string, Hour>()
  for (const hour of hours) {
    const known = byHour.get(hour.at)
    byHour.set(hour.at, known ? together(known, hour) : hour)
  }
  return [...byHour.values()].sort((a, b) => a.at.localeCompare(b.at))
}

function parse<T>(text: string | undefined, none: T): T {
  try {
    return (JSON.parse(text ?? '') as T | null) ?? none
  } catch {
    return none
  }
}

const hoursIn = (text: string | undefined): Hour[] => parse<{ hours?: Hour[] }>(text, {}).hours ?? []

/** Every hour kept, in their order. */
export async function readHours(store: Store = localStore()): Promise<Hour[]> {
  const files = (await store.list(COMPUTER, DIR).catch((): string[] => [])).filter(file => /\/\d{4}-\d{2}\.json$/.test(file))
  return merged((await Promise.all(files.map(async file => hoursIn(await store.read(COMPUTER, file).catch(() => undefined))))).flat())
}

/** Add what was measured since the last save to what is kept. */
export async function saveHours(hours: readonly Hour[], store: Store = localStore()): Promise<void> {
  if (hours.length === 0) return
  await store.save(COMPUTER, async files => {
    const changes: Record<string, string> = {}
    for (const file of new Set(hours.map(hour => monthFile(hour.at)))) {
      const kept = merged([...hoursIn(await files.read(file)), ...hours.filter(hour => monthFile(hour.at) === file)])
      changes[file] = `${JSON.stringify({ hours: kept })}\n`
    }
    return changes
  })
}

/** The most agents at work at once on each day before anything was measured, by the day (`2026-12-30`); none while they are not counted yet. */
export async function readEarlier(store: Store = localStore()): Promise<Record<string, number> | undefined> {
  return parse<{ days?: Record<string, number> }>(await store.read(COMPUTER, EARLIER).catch(() => undefined), {}).days
}

export async function saveEarlier(days: Record<string, number>, store: Store = localStore()): Promise<void> {
  await store.save(COMPUTER, { [EARLIER]: `${JSON.stringify({ days })}\n` })
}
