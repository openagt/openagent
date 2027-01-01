import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as breathe } from 'node:timers/promises'
import { sessionOfProcess } from '@openagt/sessions'

/**
 * What each session's processes use: the CPU time they took since the last look, and their memory now. A process is a
 * session's by the mark its session gave it (`sessionOfProcess`): its agent, the builds and tests it runs, and a server it left.
 * One started for it by another program, as a container is by Docker, has no mark, and is none of its.
 *
 * Linux only, through `/proc`: elsewhere no process is anyone's.
 */

/** What a session uses. */
export interface Use {
  /** The CPU time its processes took since the last look, in the unit of {@link CpuLook}'s `busy`. */
  cpu: number
  /** The memory they hold now, in bytes: theirs alone, not the files several processes read the same copy of. */
  memory: number
}

/** A process at one look. */
interface Seen {
  ppid: number
  session: string | undefined
  /** The CPU time it took since it started, with its children's that ended: a build is thousands of short ones, which no look sees. */
  time: number
}

/** What a process is known by: a pid is given again, but not with the same start. */
type Key = string

/**
 * How many processes are read before anything else gets its turn. Each file is read at once, not awaited: `/proc` is no
 * disk, a file of it takes some 10 µs, and awaiting hundreds of them every few seconds costs several times what reading them does.
 */
const BATCH = 100

/** A file of `/proc`; empty for a process that is gone. */
function text(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** The parent, the CPU time and the start of a process, by its `stat`; undefined for one that is gone. */
function read(stat: string): { ppid: number; time: number; start: string } | undefined {
  // Its name, between the parentheses, may hold spaces and parentheses itself.
  const close = stat.lastIndexOf(')')
  if (close < 0) return undefined
  const fields = stat.slice(close + 2).trim().split(' ')
  // utime, stime, then the same of its children that ended.
  return { ppid: Number(fields[1]), time: [11, 12, 13, 14].reduce((sum, at) => sum + Number(fields[at]), 0), start: fields[19] ?? '' }
}

/** The memory a process holds that is its alone, in bytes, by its `status`. */
const ownMemory = (status: string): number => Number(/^RssAnon:\s+(\d+) kB$/m.exec(status)?.[1] ?? 0) * 1024

/** What the CPU time of each session's processes grew by from one look to the next. */
function growth(before: ReadonlyMap<Key, Seen>, now: ReadonlyMap<Key, Seen>): Map<string, number> {
  const grown = new Map<string, number>()
  const add = (session: string, time: number): void => void grown.set(session, (grown.get(session) ?? 0) + time)
  for (const [key, { session, time }] of now) if (session !== undefined) add(session, time - (before.get(key)?.time ?? 0))
  // One that ended since: its time went to the closest of its parents still there, with what was counted of it before.
  const byPid = new Map([...before].map(([key, seen]) => [Number(key.split(' ')[0]), { key, ...seen }]))
  for (const [key, { session, time, ppid }] of before) {
    if (session === undefined || now.has(key)) continue
    let parent = byPid.get(ppid)
    while (parent !== undefined && !now.has(parent.key)) parent = byPid.get(parent.ppid)
    if (parent?.session === session) add(session, -time)
  }
  return grown
}

/** Looks at every process, one look after another: each says what every session used since the one before; the first, only their memory. */
export function processLooks(proc = '/proc', sessionOf: (pid: number) => Promise<string | undefined> = sessionOfProcess): () => Promise<Map<string, Use>> {
  let before: Map<Key, Seen> | undefined
  /** Whose each process is: its mark is read once, as it never changes. */
  let sessions = new Map<Key, { session: string | undefined }>()
  return async () => {
    const pids = (await readdir(proc).catch((): string[] => [])).filter(name => /^\d+$/.test(name))
    const now = new Map<Key, Seen>()
    const marks = new Map<Key, { session: string | undefined }>()
    const memory = new Map<string, number>()
    for (const [at, pid] of pids.entries()) {
      if (at % BATCH === BATCH - 1) await breathe()
      const seen = read(text(join(proc, pid, 'stat')))
      if (seen === undefined) continue
      const key = `${pid} ${seen.start}`
      const known = sessions.get(key)
      const session = known ? known.session : await sessionOf(Number(pid))
      // One with no mark that was not there at the last look is asked once more: it may be about to become the program it was started for.
      if (known || session !== undefined || before?.has(key)) marks.set(key, { session })
      now.set(key, { ppid: seen.ppid, time: seen.time, session })
      if (session !== undefined) memory.set(session, (memory.get(session) ?? 0) + ownMemory(text(join(proc, pid, 'status'))))
    }
    const grown = before ? growth(before, now) : undefined
    before = now
    sessions = marks
    return new Map([...memory].map(([session, held]) => [session, { cpu: Math.max(0, grown?.get(session) ?? 0), memory: held }]))
  }
}
