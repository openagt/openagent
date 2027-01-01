import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { SESSION_ID_ENV } from './folder/session-id.js'
import { isSessionId } from './record.js'

/**
 * What sessions leave running on this computer (#2608): the processes their agents started that
 * outlive the turn, a server to show a mock or a retry waiting in the background. Nothing kills
 * them when a turn ends, since leaving one running is sometimes wanted: they are shown, and stopped
 * when a person asks or when their session is deleted.
 *
 * A session's processes are found by the `OPENAGENT_SESSION_ID` its session's process is started with
 * (`runner.ts`): every process the agent starts inherits it, whatever process group or session it
 * moved to. One started with an emptied environment (`env -i`, `systemd-run --user`) loses it and
 * is not seen. Every session works as the dashboard's own user, so `/proc` shows each one's environment;
 * another user's processes cannot be read, and are never listed nor stopped.
 *
 * Linux only, through `/proc`: elsewhere nothing is found.
 */

/** A port a process listens on, at the address it is bound to as `/proc` writes it: `0.0.0.0`, `127.0.0.1`, `::`. */
export interface Listening {
  address: string
  port: number
}

/** A process of this computer's, as one look at `/proc` saw it. */
export interface SeenProcess {
  pid: number
  ppid: number
  /** Its process group. */
  pgid: number
  /** When it started, in clock ticks after the boot (`/proc/<pid>/stat`'s 22nd field): with the pid, what tells it from a later process given the same pid. */
  startTicks: number
  /** When it started, ISO 8601. */
  startedAt: string
  /** Its command line, its arguments joined by spaces. */
  command: string
  /** The session whose agent started it, by the id it carries in {@link SESSION_ID_ENV}; none for a process no session started, or one whose environment cannot be read. */
  sessionId?: string
  /** The folder it works in, when it can be read. */
  cwd?: string
  /** What it listens on: read only for a process a session started. */
  ports: Listening[]
  /** It is in a network of its own (`netns-run`): its ports are not this computer's. */
  ownNetwork: boolean
}

/** Where the scan reads: `/proc`, a fake one in a test, and the clock ticks a second has there. */
export interface ProcRoot {
  root: string
  /** `getconf CLK_TCK`: 100 on every Linux in use. */
  ticksPerSecond: number
}

export const PROC: ProcRoot = { root: '/proc', ticksPerSecond: 100 }

/** The fields of `/proc/<pid>/stat` after the command's name, which may itself hold spaces and parentheses. */
function statFields(raw: string): string[] | undefined {
  const close = raw.lastIndexOf(')')
  return close < 0 ? undefined : raw.slice(close + 2).trim().split(/\s+/)
}

/** When the computer booted, in ms since the epoch: `/proc/stat`'s `btime`. */
async function bootMs(proc: ProcRoot): Promise<number | undefined> {
  const raw = await readFile(join(proc.root, 'stat'), 'utf8').catch(() => '')
  const line = /^btime (\d+)$/m.exec(raw)
  return line ? Number(line[1]) * 1000 : undefined
}

/** Whether there is a `/proc` to read at all: a computer with none (macOS) has nothing to find, one whose look failed has not looked. */
async function hasProc(proc: ProcRoot): Promise<boolean> {
  return stat(proc.root).then(
    found => found.isDirectory(),
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return false
      throw err
    },
  )
}

/** The session id a process's environment carries, when it can be read and carries one. */
function markIn(environ: string): string | undefined {
  for (const pair of environ.split('\0')) {
    if (!pair.startsWith(`${SESSION_ID_ENV}=`)) continue
    const id = pair.slice(SESSION_ID_ENV.length + 1)
    return isSessionId(id) ? id : undefined
  }
  return undefined
}

/** The session this process was started from, if any: its own processes are not what a session left. */
const OWN_MARK = process.env[SESSION_ID_ENV]

/** One IPv4 address as `/proc/net/tcp` writes it: 8 hex digits, the bytes in the computer's order (little-endian). */
function ipv4(hex: string): string {
  const bytes = [0, 2, 4, 6].map(at => parseInt(hex.slice(at, at + 2), 16))
  return bytes.reverse().join('.')
}

/** One IPv6 address as `/proc/net/tcp6` writes it: 32 hex digits, four 32-bit words each little-endian; `::` and an IPv4 one mapped into it as people write them. */
function ipv6(hex: string): string {
  const bytes: number[] = []
  for (let word = 0; word < 4; word++) {
    const part = hex.slice(word * 8, word * 8 + 8)
    for (const at of [6, 4, 2, 0]) bytes.push(parseInt(part.slice(at, at + 2), 16))
  }
  if (bytes.every(b => b === 0)) return '::'
  if (bytes.slice(0, 10).every(b => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) return `::ffff:${bytes.slice(12).join('.')}`
  if (bytes.slice(0, 15).every(b => b === 0) && bytes[15] === 1) return '::1'
  const groups: string[] = []
  for (let at = 0; at < 16; at += 2) groups.push(((bytes[at]! << 8) | bytes[at + 1]!).toString(16))
  return groups.join(':')
}

/** The listening sockets of a network's table (`/proc/<pid>/net/tcp` or `tcp6`), by their inode. */
export function listeningIn(table: string, v6: boolean): Map<string, Listening> {
  const found = new Map<string, Listening>()
  for (const line of table.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/)
    // `sl local rem st tx:rx tr:when retrnsmt uid timeout inode`: state 0A is LISTEN.
    if (cols.length < 10 || cols[3] !== '0A') continue
    const [addr, port] = cols[1]!.split(':')
    if (addr === undefined || port === undefined) continue
    found.set(cols[9]!, { address: v6 ? ipv6(addr) : ipv4(addr), port: parseInt(port, 16) })
  }
  return found
}

/** What a process listens on: its sockets matched against the listening rows of its own network's tables. */
async function portsOf(proc: ProcRoot, pid: number): Promise<Listening[]> {
  const dir = join(proc.root, String(pid))
  const fds = await readdir(join(dir, 'fd')).catch((): string[] => [])
  const inodes = new Set<string>()
  await Promise.all(
    fds.map(async fd => {
      const target = await readlink(join(dir, 'fd', fd)).catch(() => '')
      const socket = /^socket:\[(\d+)\]$/.exec(target)
      if (socket) inodes.add(socket[1]!)
    }),
  )
  if (inodes.size === 0) return []
  const [tcp, tcp6] = await Promise.all(['tcp', 'tcp6'].map(name => readFile(join(dir, 'net', name), 'utf8').catch(() => '')))
  const ports: Listening[] = []
  for (const [inode, listening] of [...listeningIn(tcp!, false), ...listeningIn(tcp6!, true)]) {
    if (inodes.has(inode) && !ports.some(p => p.address === listening.address && p.port === listening.port)) ports.push(listening)
  }
  return ports.sort((a, b) => a.port - b.port)
}

/**
 * The session that marked the process `pid` of `proc`, or one of the processes it comes from: none for a process no session started, one
 * that is gone, and everywhere but on Linux. Another user's environment cannot be read: such a process is no session's. Nor
 * is one of the session this dashboard was started from (a dashboard run from a session, by a test or by hand): that
 * session's processes are the dashboard's own, itself among them, never offered to stop.
 */
async function sessionIn(proc: ProcRoot, pid: number): Promise<string | undefined> {
  const mark = markIn(await readFile(join(proc.root, String(pid), 'environ'), 'utf8').catch(() => ''))
  return pid === process.pid || mark === OWN_MARK ? undefined : mark
}

/** The session that started a process of this computer, or one of the processes it comes from ({@link runIn}). */
export const sessionOfProcess = (pid: number): Promise<string | undefined> => sessionIn(PROC, pid)

/** One process as `/proc` shows it now; undefined when it is gone, or its stat cannot be read. */
async function seeProcess(proc: ProcRoot, pid: number, boot: number, network: string | undefined): Promise<SeenProcess | undefined> {
  const dir = join(proc.root, String(pid))
  const stat = statFields(await readFile(join(dir, 'stat'), 'utf8').catch(() => ''))
  if (!stat || stat.length < 20) return undefined
  const startTicks = Number(stat[19])
  const seen: SeenProcess = {
    pid,
    ppid: Number(stat[1]),
    pgid: Number(stat[2]),
    startTicks,
    startedAt: new Date(boot + (startTicks / proc.ticksPerSecond) * 1000).toISOString(),
    command: '',
    ports: [],
    ownNetwork: false,
  }
  const sessionId = await sessionIn(proc, pid)
  if (sessionId === undefined) return seen
  const [cmdline, cwd, ports, net] = await Promise.all([
    readFile(join(dir, 'cmdline'), 'utf8').catch(() => ''),
    readlink(join(dir, 'cwd')).catch(() => undefined),
    portsOf(proc, pid),
    readlink(join(dir, 'ns', 'net')).catch(() => undefined),
  ])
  return {
    ...seen,
    sessionId,
    command: cmdline.split('\0').filter(Boolean).join(' '),
    ...(cwd !== undefined ? { cwd } : {}),
    ports,
    ownNetwork: network !== undefined && net !== undefined && net !== network,
  }
}

/**
 * Every process of this computer, each a session started with what it is and listens on: one look at
 * `/proc`. A process that ends while it is read is left out. `[]` where there is no `/proc`; a
 * look that fails throws, so a reader never takes it for nothing running.
 */
export async function scanProcesses(proc: ProcRoot = PROC): Promise<SeenProcess[]> {
  if (!(await hasProc(proc))) return []
  const boot = await bootMs(proc)
  if (boot === undefined) throw new Error(`${proc.root}/stat says no boot time`)
  const entries = await readdir(proc.root)
  // The network this process is in: a process in another is in one of its own.
  const network = await readlink(join(proc.root, 'self', 'ns', 'net')).catch(() => undefined)
  const pids = entries.filter(name => /^\d+$/.test(name)).map(Number)
  const seen = await Promise.all(pids.map(pid => seeProcess(proc, pid, boot, network)))
  return seen.filter(one => one !== undefined)
}

/** What of a session the scan is told: the process its card names (its runner's), and whether the card says it works. */
export interface SessionAlive {
  id: string
  /** The process the session's card names: its own, which runs its agent. */
  pid?: number
  /** Its card says it works. */
  working?: boolean
}

/**
 * The processes `session` left running among those seen: the ones its id marks, but its own process
 * (the one its card names, while that one is still its) and what runs under it, which are the session
 * at work, its agent's commands with them. Once the session's process has ended, everything it marked
 * is left over.
 */
export function leftOf(processes: readonly SeenProcess[], session: SessionAlive): SeenProcess[] {
  const byPid = new Map(processes.map(one => [one.pid, one] as const))
  const own = session.pid !== undefined ? byPid.get(session.pid) : undefined
  // A pid of the card's taken since by a process another session started is no longer its. One with no
  // mark is the session's own while its card says it works: `agent-runner run` started by hand has
  // none, though its agent has.
  const live = own !== undefined && (own.sessionId === session.id || (own.sessionId === undefined && session.working === true)) ? own.pid : undefined
  const underLive = (one: SeenProcess): boolean => {
    if (live === undefined) return false
    const passed = new Set<number>()
    for (let at: SeenProcess | undefined = one; at && !passed.has(at.pid); at = byPid.get(at.ppid)) {
      if (at.pid === live) return true
      passed.add(at.pid)
    }
    return false
  }
  return processes.filter(one => one.sessionId === session.id && !underLive(one))
}

/** The signals a stop sends, and how long it waits between them. */
export interface StopDeps {
  kill?: (pid: number, signal: NodeJS.Signals) => void
  wait?: (ms: number) => Promise<void>
  graceMs?: number
}

/** How long a process is given to end on SIGTERM before SIGKILL. */
export const STOP_GRACE_MS = 5_000

/** Whether a pid may be signalled at all: never init, nor a whole group by a pid of 0 or below, nor this process. */
function signallable(pid: number): boolean {
  return Number.isInteger(pid) && pid > 1 && pid !== process.pid
}

/**
 * Stop processes a session left running, each told SIGTERM, then SIGKILL after {@link STOP_GRACE_MS}
 * for one still there (the same pid and start time). A process leading a group whose every member
 * is among them is told as its group, so what it started goes with it. Only processes of `left` are
 * ever signalled: the caller hands what {@link leftOf} found in a scan made just now.
 */
export async function stopProcesses(left: readonly SeenProcess[], again: () => Promise<readonly SeenProcess[]>, all: readonly SeenProcess[], deps: StopDeps = {}): Promise<void> {
  const kill = deps.kill ?? ((pid, signal) => process.kill(pid, signal))
  const wait = deps.wait ?? (ms => new Promise<void>(done => setTimeout(done, ms)))
  const ours = new Set(left.map(one => one.pid))
  const tell = (targets: readonly SeenProcess[], signal: NodeJS.Signals): void => {
    const groups = new Set<number>()
    for (const one of targets) {
      const group = all.filter(member => member.pgid === one.pgid)
      const wholeGroup = one.pgid === one.pid && group.every(member => ours.has(member.pid)) && one.pgid !== process.pid
      try {
        if (wholeGroup && signallable(one.pgid)) {
          if (groups.has(one.pgid)) continue
          groups.add(one.pgid)
          kill(-one.pgid, signal)
        } else if (signallable(one.pid)) kill(one.pid, signal)
      } catch {
        // Gone between the look and the signal.
      }
    }
  }
  tell(left, 'SIGTERM')
  await wait(deps.graceMs ?? STOP_GRACE_MS)
  const after = await again()
  const still = left.filter(one => after.some(now => now.pid === one.pid && now.startTicks === one.startTicks && now.sessionId === one.sessionId))
  if (still.length > 0) tell(still, 'SIGKILL')
}
