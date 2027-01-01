import { hostname } from 'node:os'
import { leftOf, scanProcesses, stopProcesses, type Listening, type SeenProcess, type StopDeps } from '../leftovers.js'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { logDiaryFile, type BackgroundTask } from '@openagt/agent-driver'
import { byGivenName } from '../given-name.js'
import { parseDiary, type AnyDiaryLine, type CardStatus } from '../record.js'
import { findSession } from '../record-store.js'
import { liveDir } from './live-card.js'
import { cardOf, checkoutOf, processOf } from './host.js'

/**
 * What the sessions of this computer leave running (#2608), by session: the processes its agent
 * started that live on outside its session's own (`leftovers.ts`), and, while its agent only waits on
 * work in the background, that work (a `sleep 2400; … github open` retry keeps its session
 * working for as long). Shown on the session's page and the Overview; stopped by a person, or with
 * the session when it is deleted, never at a turn's end.
 */

/** A place sessions are kept: a project's folder, or the sessions home for those with no project (`projectId` absent). */
export interface SessionPlace {
  dir: string
  projectId?: string
}

/**
 * What a session left running, as the dashboard shows it: a process whose parent is none of what it
 * left (the top of what one command started: `netns-run`, its `unshare`, the server, its
 * `slirp4netns`), with what runs under it.
 */
export interface LeftProcess {
  pid: number
  /** With the pid, what a stop names it by: a process given the same pid later is not stopped. */
  startTicks: number
  startedAt: string
  /** The command a person recognizes it by: what runs under the shells it was started through ({@link namedIn}). */
  command: string
  /** The command it was started with, where it is not {@link command}: the shell's, as it was asked (`mkdir … && nohup python3 -m http.server 8731 &`). */
  startedWith?: string
  cwd?: string
  /** What it and the processes under it listen on. */
  ports: Listening[]
  /** Every one of them that listens does so in a network of its own (`netns-run`): its ports cannot be opened from here. */
  ownNetwork: boolean
  /** How many processes run under it. */
  under: number
}

/** A session with something left running. */
export interface LeftSession {
  sessionId: string
  /** Where its sessions are kept: its project, or `noProject` for a session with no project. */
  projectId?: string
  noProject?: true
  /** Its name, as its list shows it. */
  title?: string
  status: CardStatus
  endedAt?: string
  /** What it left running outside its session's own process. */
  processes: LeftProcess[]
  /** The work in the background its agent waits on, while it works and waits on nothing else. */
  waiting: BackgroundTask[]
}

/** The processes under `top` among `left`, by their parents: what it started, however deep. */
export function underOf(top: SeenProcess, left: readonly SeenProcess[]): SeenProcess[] {
  const found: SeenProcess[] = []
  const tops = new Set([top.pid])
  for (let grew = true; grew; ) {
    grew = false
    for (const one of left) {
      if (tops.has(one.pid) || !tops.has(one.ppid)) continue
      tops.add(one.pid)
      found.push(one)
      grew = true
    }
  }
  return found
}

/** The shells a command can be handed to on their command line. */
const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'fish'])

/** A shell handed its commands on its command line (`bash -c …`, `sh -lc …`): what a coding agent runs a command in, and a background `… &` list forks again. */
export function isShellRunning(command: string): boolean {
  const [program, flag] = command.trim().split(/\s+/)
  return program !== undefined && SHELLS.has(program.slice(program.lastIndexOf('/') + 1)) && flag !== undefined && /^-[a-z]*c[a-z]*$/.test(flag)
}

/** Claude Code's command, as its shell is handed it: `… && eval '<the command>' \< /dev/null && pwd -P >| …`, quotes inside it closed and reopened (`'"'"'`, `'\''`). */
const EVALED = /&& eval '((?:'"'"'|'\\''|[^'])*)'/

/**
 * What a shell handed its commands on its command line was asked to run, as the agent wrote it:
 * the command inside Claude Code's wrapper (its snapshot sourced, its options set, then `eval`),
 * else everything after the shell's flag.
 */
export function askedOf(command: string): string {
  const evaled = EVALED.exec(command)
  if (evaled) return evaled[1]!.replaceAll(`'"'"'`, "'").replaceAll(`'\\''`, "'").trim()
  return command.trim().split(/\s+/).slice(2).join(' ')
}

/**
 * The process of a tree a person recognizes it by: from its top, down through each shell handed
 * its commands on its command line, to what that shell runs, the one whose tree listens on a port
 * first, else the earliest. `bash -c 'mkdir … && nohup python3 -m http.server 8731 &'` is named by
 * its `python3 -m http.server 8731`.
 */
export function namedIn(top: SeenProcess, tree: readonly SeenProcess[]): SeenProcess {
  let at = top
  const passed = new Set<number>()
  while (isShellRunning(at.command) && !passed.has(at.pid)) {
    passed.add(at.pid)
    const children = tree.filter(one => one.ppid === at.pid).sort((a, b) => a.startTicks - b.startTicks)
    const next = children.find(child => [child, ...underOf(child, tree)].some(one => one.ports.length > 0)) ?? children[0]
    if (next === undefined) break
    at = next
  }
  return at
}

/** What a process is called on its row: a shell handed its commands, by what it was asked; any other, by its command line. */
function commandOf(one: SeenProcess): string {
  return isShellRunning(one.command) ? askedOf(one.command) : one.command
}

/** What a session left, one row per tree: each process whose parent is none of the others, named by the command in it a person recognizes ({@link namedIn}), with the ports of every one in its tree. */
export function leftTrees(left: readonly SeenProcess[]): LeftProcess[] {
  const pids = new Set(left.map(one => one.pid))
  return left
    .filter(one => !pids.has(one.ppid))
    .map(top => {
      const tree = [top, ...underOf(top, left)]
      const listening = tree.filter(one => one.ports.length > 0)
      const ports = listening.flatMap(one => one.ports).filter((port, at, all) => all.findIndex(other => other.address === port.address && other.port === port.port) === at)
      const command = commandOf(namedIn(top, tree))
      const startedWith = commandOf(top)
      return {
        pid: top.pid,
        startTicks: top.startTicks,
        startedAt: top.startedAt,
        command,
        ...(startedWith !== command ? { startedWith } : {}),
        ...(top.cwd !== undefined ? { cwd: top.cwd } : {}),
        ports: ports.sort((a, b) => a.port - b.port),
        ownNetwork: listening.length > 0 ? listening.every(one => one.ownNetwork) : top.ownNetwork,
        under: tree.length - 1,
      }
    })
    .sort((a, b) => a.startTicks - b.startTicks)
}

/**
 * The work in the background a working session's agent waits on, as its diary says it last: the set
 * its driver says each time the agent goes idle on it (an empty set as it wakes). Its subagents
 * aside: their rows say them.
 */
export function waitingIn(diary: readonly AnyDiaryLine[]): BackgroundTask[] {
  const subagents = new Set(diary.flatMap(line => (line.kind === 'subagent' && typeof line['task'] === 'string' ? [line['task']] : [])))
  for (let at = diary.length - 1; at >= 0; at--) {
    const line = diary[at]!
    if (line.kind !== 'background') continue
    const tasks = Array.isArray(line['tasks']) ? (line['tasks'] as BackgroundTask[]) : []
    return tasks.filter(task => typeof task?.id === 'string' && typeof task.since === 'string' && !subagents.has(task.id))
  }
  return []
}

/** What a session is, as its card in one of the places says it: where it is kept, its process, how it stands. */
interface SessionFound {
  place?: SessionPlace
  pid?: number
  title?: string
  status?: CardStatus
  endedAt?: string
}

async function findSessionIn(places: readonly SessionPlace[], id: string, here: string): Promise<SessionFound> {
  for (const place of places) {
    const card = await cardOf(place.dir, id).catch(() => undefined)
    if (!card) continue
    const { pid, host } = processOf(card)
    const named = byGivenName(card, await findSession(place.dir, id).catch(() => undefined))
    const title = named.title ?? (named.intent || undefined)
    return {
      place,
      // A process of another computer's is none of this one's.
      ...(pid !== undefined && (host === undefined || host === here) ? { pid } : {}),
      ...(title !== undefined ? { title } : {}),
      status: card.status,
      ...(card.endedAt !== undefined ? { endedAt: card.endedAt } : {}),
    }
  }
  return {}
}

export interface LeftRunningDeps {
  scan?: () => Promise<SeenProcess[]>
  /** This computer's name, as the cards of its sessions say it. */
  host?: string
}

/**
 * What one read says is left running: each session with something left, and the sessions it could
 * not read this time though processes they started still run. Such a session's card or diary was
 * not there to read, as when its session ends and its record is written; or it is another
 * dashboard's. What was shown of it stands until a read says it is gone.
 */
export interface LeftRead {
  sessions: LeftSession[]
  /** The sessions, by id, with processes running that this read could not place or read. */
  unread: string[]
}

/** A working session's diary, or `undefined` when it cannot be read now. */
async function diaryOf(checkout: string, id: string): Promise<AnyDiaryLine[] | undefined> {
  const raw = await readFile(join(liveDir(checkout), logDiaryFile(id)), 'utf8').catch(() => undefined)
  return raw === undefined ? undefined : parseDiary(raw)
}

/**
 * Every session of `places` with something left running, newest first; with `only`, that session
 * alone. A process marked with a session none of the places knows is never listed: it may be a session of
 * another dashboard's on this computer (a demo's, a second install's) at work, whose own process
 * is not known here, and stopping it would stop that session. It is said `unread`, as one whose card
 * cannot be read right now is.
 */
export async function leftRunning(places: readonly SessionPlace[], only?: string, deps: LeftRunningDeps = {}): Promise<LeftRead> {
  const seen = await (deps.scan ?? scanProcesses)()
  const ids = [...new Set(seen.flatMap(one => (one.sessionId !== undefined && (only === undefined || one.sessionId === only) ? [one.sessionId] : [])))]
  const here = deps.host ?? hostname()
  const unread: string[] = []
  const sessions = await Promise.all(
    ids.map(async (sessionId): Promise<LeftSession | undefined> => {
      const found = await findSessionIn(places, sessionId, here)
      if (found.place === undefined) {
        unread.push(sessionId)
        return undefined
      }
      const processes = leftTrees(leftOf(seen, { id: sessionId, ...(found.pid !== undefined ? { pid: found.pid } : {}), working: found.status === 'running' }))
      const diary = found.status === 'running' ? await diaryOf(await checkoutOf(found.place.dir, sessionId), sessionId) : []
      if (diary === undefined) {
        unread.push(sessionId)
        return undefined
      }
      const waiting = waitingIn(diary)
      if (processes.length === 0 && waiting.length === 0) return undefined
      return {
        sessionId,
        ...(found.place.projectId !== undefined ? { projectId: found.place.projectId } : { noProject: true as const }),
        ...(found.title !== undefined ? { title: found.title } : {}),
        status: found.status!,
        ...(found.endedAt !== undefined ? { endedAt: found.endedAt } : {}),
        processes,
        waiting,
      }
    }),
  )
  return { sessions: sessions.filter(session => session !== undefined).sort((a, b) => (a.sessionId < b.sessionId ? 1 : a.sessionId > b.sessionId ? -1 : 0)), unread: unread.sort() }
}

export interface StopLeftDeps extends LeftRunningDeps, StopDeps {}

/**
 * Stop what the session `sessionId` left running: every such process, or the one `target` names, by its
 * pid and start time. What is stopped is looked up again now, by the session's mark: a pid named that
 * no longer is one of the session's left processes (it ended, or another process took the pid, or
 * it is the session's own at work) is never signalled, nor anything of a session the places do not know. How many processes were told to stop.
 */
export async function stopLeft(places: readonly SessionPlace[], sessionId: string, target?: { pid: number; startTicks: number }, deps: StopLeftDeps = {}): Promise<number> {
  const scan = deps.scan ?? scanProcesses
  const seen = await scan()
  const found = await findSessionIn(places, sessionId, deps.host ?? hostname())
  // A session none of the places knows may be another dashboard's at work: nothing of it is stopped.
  if (found.place === undefined) return 0
  const sessionLeft = leftOf(seen, { id: sessionId, ...(found.pid !== undefined ? { pid: found.pid } : {}), working: found.status === 'running' })
  const named = target === undefined ? undefined : sessionLeft.find(one => one.pid === target.pid && one.startTicks === target.startTicks)
  if (target !== undefined && named === undefined) return 0
  // A process named is stopped with what runs under it, and with its group when it leads one.
  const left = named === undefined ? sessionLeft : [named, ...underOf(named, sessionLeft), ...sessionLeft.filter(one => one !== named && named.pgid === named.pid && one.pgid === named.pid)].filter((one, at, all) => all.indexOf(one) === at)
  if (left.length === 0) return 0
  await stopProcesses(left, scan, seen, deps)
  return left.length
}
