import type { LeftProcess, LeftRead, LeftRun } from '../src/engine/left-running.js'

// What the dashboard makes of what sessions left running (#2608): what stays on screen from one
// read to the next, where a port opens from the browser, and when something left is old.

/** How long after it started, or after its session ended, something left running is marked old: marked, never stopped. */
export const OLD_MS = 24 * 60 * 60_000

/** The addresses a server bound to this computer's loopback alone listens on. */
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/

/** Whether `hostname`, the one the dashboard is opened at, is this computer's own loopback name. */
function onLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || LOOPBACK.test(hostname)
}

/**
 * The address a process's server opens at in this browser: its first port, on the name the
 * dashboard itself is opened at (`location.hostname`, this computer's as the browser reaches it),
 * when the browser can reach it there: never one in a network of its own (`netns-run`), and one on
 * the loopback alone only from a dashboard opened on it. In the OpenAgent that runs in a VM, every
 * port opens at the VM's address (`vm`).
 */
export function openAddress(left: Pick<LeftProcess, 'ports' | 'ownNetwork'>, location: { protocol: string; hostname: string }, vm?: string): string | undefined {
  if (left.ownNetwork) return undefined
  const hostname = vm ?? location.hostname
  const reachable = left.ports.find(port => !LOOPBACK.test(port.address) || onLoopback(hostname))
  if (reachable === undefined) return undefined
  // A secure dashboard opens its servers as plain http: few of them speak TLS.
  return `http://${hostname}:${reachable.port}/`
}

/** Whether something left running is old: it started over {@link OLD_MS} ago, or its session ended that long ago. */
export function isOld(run: Pick<LeftRun, 'endedAt'>, startedAt: string, now: number): boolean {
  return now - Date.parse(startedAt) > OLD_MS || (run.endedAt !== undefined && now - Date.parse(run.endedAt) > OLD_MS)
}

/** Its ports as a few words: `port 8765`, `ports 3000, 3001`. */
export function portsSaid(left: Pick<LeftProcess, 'ports'>): string | undefined {
  const ports = [...new Set(left.ports.map(port => port.port))]
  if (ports.length === 0) return undefined
  return `${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}`
}

/** The shells that run a script handed to them: `bash /usr/local/bin/netns-run …` is the script's command. */
const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'fish'])

/**
 * A command as a row says it, short: the programs it opens with named without their folders, a
 * shell running a script left out (`/bin/bash /usr/local/bin/netns-run python3 …` → `netns-run
 * python3 …`), and its lines and runs of spaces as one space. The whole of it is the row's hover.
 */
export function shortCommand(command: string): string {
  const words = command.trim().split(/\s+/)
  let at = 0
  while (at < words.length && words[at]!.startsWith('/') && words[at]!.length > 1) {
    words[at] = words[at]!.slice(words[at]!.lastIndexOf('/') + 1)
    at++
  }
  if (words.length > 1 && SHELLS.has(words[0]!) && !words[1]!.startsWith('-')) words.shift()
  return words.join(' ')
}

/**
 * What stays on screen after a read: the sessions it read, and each one shown before that it could
 * not read this time (`unread`: its card or diary not there for a moment, as its run ends and its
 * record is written), as it was shown. A session goes only once a read says so: it read the
 * session and found nothing left, or no process the session started runs any more.
 */
export function keptRuns(shown: readonly LeftRun[], read: LeftRead): LeftRun[] {
  const listed = new Set(read.runs.map(run => run.runId))
  const unread = new Set(read.unread)
  const kept = shown.filter(run => !listed.has(run.runId) && unread.has(run.runId))
  return [...read.runs, ...kept].sort((a, b) => (a.runId < b.runId ? 1 : a.runId > b.runId ? -1 : 0))
}
