import { useSyncExternalStore } from 'react'
import type { AppChange } from '../../src/plugin.js'
import type { Again } from './use-async.js'
import { heard } from './rpc.js'

// OpenAgent tells the page the moment the sessions of a project change, here or on another computer
// (`/_rpc/changes`), and the reads that list sessions read again at once; and the moment a pull
// request stands otherwise, when the reads that show one (the rows of the sessions, a session's own page)
// read again together, so none says "open" of a request another already says is merged. While it tells, those
// reads poll only as a safety, slowly: a told change is never waited for. One WebSocket for the
// whole page, open while a read listens and the tab is shown, opened again when it drops, and every
// listener reads again then, for what changed meanwhile. A WebSocket, because a browser holds at most
// six plain connections to one address over http, all its windows together: with a stream of changes
// and one of its session in each window, a third window left none for the calls, and every window hung.

/** How often a read of the sessions polls while OpenAgent tells it of every change. */
export const TOLD_EVERY_MS = 15_000

/** How soon a stream that dropped is opened again. */
const OPEN_AGAIN_MS = 3_000

/** Told a project whose sessions changed, or every project (`undefined`) when the stream opened again, and each time a number of its own. */
type Listener = (projectId: string | undefined, turn: number) => void

const listeners = new Set<Listener>()
/** The reads of a session's pull request, told each time a request moved, and when the stream opened again. */
const prListeners = new Set<(turn: number) => void>()
const openListeners = new Set<() => void>()
let stream: WebSocket | undefined
let open = false
let opened = false
let turn = 0

function setOpen(now: boolean): void {
  if (open === now) return
  open = now
  for (const listener of [...openListeners]) listener()
}

function tell(projectId: string | undefined): void {
  turn++
  for (const listener of [...listeners]) listener(projectId, turn)
}

/** Everything reads again: what changed while the stream was down, or a pull request that moved, which every list of sessions marks too. */
function tellAll(): void {
  tell(undefined)
  for (const listener of [...prListeners]) listener(turn)
}

const listening = (): number => listeners.size + prListeners.size

const shown = (): boolean => typeof document === 'undefined' || document.visibilityState !== 'hidden'

function connect(): void {
  if (stream || typeof WebSocket === 'undefined' || listening() === 0 || !shown()) return
  const address = new URL('/_rpc/changes', window.location.href)
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
  const source = new WebSocket(address)
  stream = source
  source.onopen = () => {
    heard()
    setOpen(true)
    // Opened again: what changed while it was not is read now.
    if (opened) tellAll()
    opened = true
  }
  source.onclose = () => {
    // Let go by this page ({@link disconnect}), not dropped.
    if (stream !== source) return
    stream = undefined
    setOpen(false)
    setTimeout(connect, OPEN_AGAIN_MS)
  }
  source.onmessage = message => {
    heard()
    try {
      const change = JSON.parse(String(message.data)) as AppChange
      if (change.kind === 'sessions' && typeof change.projectId === 'string') tell(change.projectId)
      else if (change.kind === 'prs') tellAll()
    } catch {
      // A torn message is one change missed, which the next poll reads.
    }
  }
}

function disconnect(): void {
  stream?.close()
  stream = undefined
  // Opened again later, it is for a tab shown again, which reads everything then anyway.
  opened = false
  setOpen(false)
}

if (typeof document !== 'undefined') {
  // A tab not shown reads nothing, so it is told nothing: OpenAgent stops following for it.
  document.addEventListener('visibilitychange', () => (shown() ? connect() : disconnect()))
}

/**
 * Call `read` each time the sessions of `projectId` change (of any project, when it is `undefined`),
 * with the number of that change: reads that share an answer read once per change. Until the
 * answer is called.
 */
export function onSessionsChanged(projectId: string | undefined, read: (turn: number) => void): () => void {
  const listener: Listener = (changed, number) => {
    if (changed === undefined || projectId === undefined || changed === projectId) read(number)
  }
  listeners.add(listener)
  connect()
  return () => {
    listeners.delete(listener)
    if (listening() === 0) disconnect()
  }
}

/** Call `read` each time a pull request moved (merged, closed, opened), with the number of that change. Until the answer is called. */
export function onPrsChanged(read: (turn: number) => void): () => void {
  const listener = (number: number): void => read(number)
  prListeners.add(listener)
  connect()
  return () => {
    prListeners.delete(listener)
    if (listening() === 0) disconnect()
  }
}

/** Whether OpenAgent tells the page of every change of the sessions right now. */
function useSessionsTold(): boolean {
  return useSyncExternalStore(
    listener => {
      openListeners.add(listener)
      return () => openListeners.delete(listener)
    },
    () => open,
    () => false,
  )
}

/** For a read of the sessions of `projectId` (of every project, when it is `undefined`): read again at each change. */
export function sessionsAgain(projectId: string | undefined): Again {
  return read => onSessionsChanged(projectId, read)
}

/** For a read that shows a session's pull request: read again each time a request moved. */
export function prsAgain(): Again {
  return read => onPrsChanged(read)
}

/** How often a read of the sessions polls: `everyMs`, or slowly while OpenAgent tells of every change. */
export function useSessionsPace(everyMs: number): number {
  return useSessionsTold() ? Math.max(everyMs, TOLD_EVERY_MS) : everyMs
}
