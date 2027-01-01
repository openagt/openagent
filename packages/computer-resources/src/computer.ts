import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { cpus, freemem, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'

// What the whole computer does: its CPUs and its memory, whoever uses them.

/** The CPUs, as one look saw them. */
export interface CpuLook {
  /** How many there are. */
  cpus: number
  /** The time they worked, and the time that passed, all of them together since the computer started, in one unit: only the difference of two looks says something. */
  busy: number
  total: number
  /** How many tasks have work to do: those a CPU works on, and those that wait for one. */
  runnable: number
}

/** The memory, in bytes. */
export interface MemoryLook {
  total: number
  /** What is taken and could not be freed at once: not what only keeps files at hand. */
  used: number
}

export interface Computer {
  cpu(): Promise<CpuLook>
  memory(): Promise<MemoryLook>
}

/** Linux's `/proc/stat`: its line of every CPU together, a line per CPU, and how many tasks are runnable now. */
export function cpuIn(stat: string): CpuLook {
  // user nice system idle iowait irq softirq steal; the guests' time after them is in user's already. A CPU the
  // host of a virtual machine kept for others (steal) was not there to work: busy.
  const times = (/^cpu +(.+)$/m.exec(stat)?.[1] ?? '').split(' ').slice(0, 8).map(Number)
  const total = times.reduce((sum, time) => sum + time, 0)
  const idle = (times[3] ?? 0) + (times[4] ?? 0)
  const running = Number(/^procs_running (\d+)$/m.exec(stat)?.[1] ?? 0)
  // The task that reads the file is running too.
  return { cpus: stat.match(/^cpu\d+ /gm)?.length ?? 0, busy: total - idle, total, runnable: Math.max(0, running - 1) }
}

/** Linux's `/proc/meminfo`. */
export function memoryIn(meminfo: string): MemoryLook {
  const bytes = (name: string): number => Number(new RegExp(`^${name}: +(\\d+) kB$`, 'm').exec(meminfo)?.[1] ?? 0) * 1024
  const total = bytes('MemTotal')
  return { total, used: total - bytes('MemAvailable') }
}

/** Linux, through `/proc`, or a test's folder like it. */
export function linux(proc = '/proc'): Computer {
  return {
    cpu: async () => cpuIn(await readFile(join(proc, 'stat'), 'utf8')),
    memory: async () => memoryIn(await readFile(join(proc, 'meminfo'), 'utf8')),
  }
}

/** The memory macOS' `vm_stat` says is taken, as its Activity Monitor counts it: the apps', what the system holds, and what is compressed. */
export function usedIn(vmStat: string): number {
  const page = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1] ?? 0)
  const pages = (name: string): number => Number(new RegExp(`^${name}: +(\\d+)\\.$`, 'm').exec(vmStat)?.[1] ?? 0)
  return Math.max(0, pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page
}

const printed = (command: string): Promise<string> => new Promise((resolve, reject) => execFile(command, { timeout: 5_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))

/** The CPUs are all at work from this share of their time on. */
const ALL_BUSY = 0.9

/** Every other system, through Node: the load stands for the runnable tasks, but only while the CPUs are all at work, as it also counts tasks that wait for the disk, and those of the last minute. macOS' free memory leaves out what it could free at once, so there `vm_stat` is asked. */
export function elsewhere(platform: NodeJS.Platform = process.platform): Computer {
  let before = { busy: 0, total: 0 }
  return {
    async cpu() {
      const all = cpus()
      const total = all.reduce((sum, { times }) => sum + times.user + times.nice + times.sys + times.idle + times.irq, 0)
      const idle = all.reduce((sum, { times }) => sum + times.idle, 0)
      const busy = total - idle
      const waiting = busy - before.busy >= ALL_BUSY * (total - before.total)
      before = { busy, total }
      const load = loadavg()[0] ?? 0
      return { cpus: all.length, busy, total, runnable: waiting ? load : Math.min(load, all.length) }
    },
    async memory() {
      return { total: totalmem(), used: platform === 'darwin' ? usedIn(await printed('vm_stat')) : totalmem() - freemem() }
    },
  }
}

export const thisComputer = (): Computer => (process.platform === 'linux' ? linux() : elsewhere())
