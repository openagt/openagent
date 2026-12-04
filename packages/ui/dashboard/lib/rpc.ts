import type { RunFeedEvent } from '@openagt/hooks'
import type { LogWindowStart } from '../../src/client.js'
import { signedOutByServer } from './team.js'
import { BUILD_HEADER, heardBuild } from './build-watch.js'

// The dashboard's whole transport (F3): `POST /_rpc/<name>` for calls, `GET /_rpc/events` for the
// live feed. Same-origin, so there is nothing to configure.

const RPC_PREFIX = '/_rpc'

/** What the mount answers with: the return value, or the reason there is none. */
type RpcResponse = { ret?: unknown; error?: string }

/**
 * A typed stub for one RPC. `F` is the implementation's own signature, so the call is checked
 * against the real thing and a rename that misses a caller is a type error rather than a 404.
 *
 * Arguments and return value go through JSON, which is what they always did — the wire has no
 * opinion about `Date` or `Map` here because none of these RPCs pass one.
 *
 * `signal` aborts its calls' requests: a caller that gives up on an answer lets its connection go.
 */
/**
 * OpenAgent did not answer: the request never reached it (it is restarting, or stopped, or the
 * network is down), as against an answer that refused. A read that meets it keeps what it showed
 * and asks again, and the shell says so once it lasts (`use-daemon-health.ts`): a card does not
 * say it as its own error.
 */
export class Unreachable extends Error {
  constructor() {
    super('OpenAgent did not answer')
    this.name = 'Unreachable'
  }
}

/** Whether `err` is {@link Unreachable}: by its name, as a module's bundle has the class of its own copy. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof Error && err.name === 'Unreachable'
}

/** How many times OpenAgent answered this page anything: a call's answer, or a piece of one of its streams. */
let answers = 0

/** OpenAgent answered this page just now. */
export function heard(): void {
  answers++
}

/** How many times OpenAgent answered this page so far ({@link heard}): a count taken twice says whether it answered in between. */
export function heardSoFar(): number {
  return answers
}

export function rpc<F extends (...args: never[]) => unknown>(
  name: string,
  { signal }: { signal?: AbortSignal } = {},
): (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>> {
  const call = async (...args: unknown[]): Promise<unknown> => {
    // An optional argument left out must arrive left out: JSON writes a trailing `undefined` as
    // `null`, which the implementation reads as a value (`--driver null`).
    let sent = args.length
    while (sent > 0 && args[sent - 1] === undefined) sent--
    const body = JSON.stringify(args.slice(0, sent))
    // Each caller reads its own copy of the answer: one may change what it was handed.
    const { status, ok, text } = await asked(name, body, signal)
    let answer: RpcResponse
    try {
      answer = text ? (JSON.parse(text) as RpcResponse) : {}
    } catch {
      throw new Error(`${name} got a non-JSON reply (${status})`)
    }
    // Signed out of a shared machine meanwhile: the page starts again, at the sign-in.
    if (status === 401) signedOutByServer()
    if (!ok) throw new Error(answer.error ?? `${name} failed (${status})`)
    return answer.ret
  }
  return call as (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>
}

/** What OpenAgent answered a call: its status, and its body as it came. */
interface Answered {
  status: number
  ok: boolean
  text: string
}

/**
 * The reads on their way, by what they ask (the name and the arguments): a read asked again before
 * it is answered (the parts of a page that each want the same thing, as it loads) waits for the
 * same answer rather than asking OpenAgent once more.
 */
const reading = new Map<string, Promise<Answered>>()

/** How many calls that change something this page made so far. */
let changes = 0

/** How many calls that change something this page made so far: a count taken twice says whether it made one in between. */
export function changesSoFar(): number {
  return changes
}

/** The functions of each module's server part that only read, by package, as the module list says them (`onModules`). */
const moduleReads = new Map<string, ReadonlySet<string>>()

/** Learn which functions of the modules' server parts only read, from the module list, before their code calls any. */
export function knowModuleReads(modules: readonly { package: string; reads?: readonly string[] }[]): void {
  for (const module of modules) moduleReads.set(module.package, new Set(module.reads ?? []))
}

/** Whether the call `name` only reads: one of the dashboard's `on…` RPCs, or a function of a module's server part its module list says is a read. */
function onlyReads(name: string): boolean {
  const at = name.lastIndexOf('/')
  if (at < 0) return /^on[A-Z]/.test(name)
  return moduleReads.get(decodeURIComponent(name.slice(0, at)))?.has(decodeURIComponent(name.slice(at + 1))) === true
}

/**
 * Ask OpenAgent `name` with `body`. A read already on its way with the same arguments is not
 * asked again: its answer is this one's too. One with a `signal` is asked on its own, since giving
 * it up gives up its request; and a call that changes something is asked anew, and every read
 * asked after it starts is asked anew as well, so none is answered from before the change.
 */
function asked(name: string, body: string, signal: AbortSignal | undefined): Promise<Answered> {
  if (!onlyReads(name)) {
    reading.clear()
    changes++
    return send(name, body, signal)
  }
  if (signal !== undefined) return send(name, body, signal)
  const key = `${name}\n${body}`
  const already = reading.get(key)
  if (already) return already
  const sending = send(name, body, undefined).finally(() => {
    if (reading.get(key) === sending) reading.delete(key)
  })
  reading.set(key, sending)
  return sending
}

async function send(name: string, body: string, signal: AbortSignal | undefined): Promise<Answered> {
  const res = await fetch(`${RPC_PREFIX}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: signal ?? null,
  }).catch((err: unknown) => {
    // Given up on by the caller: theirs to tell. Else the request never reached OpenAgent.
    if (signal?.aborted) throw err
    throw new Unreachable()
  })
  heard()
  heardBuild(res.headers.get(BUILD_HEADER))
  // A non-JSON body means something other than the mount answered (a proxy, an error page), and
  // reporting "unexpected token <" from deep in a component is how that used to surface.
  return { status: res.status, ok: res.ok, text: await res.text() }
}

/** What the feed carries: where the window of the run's log it replays starts (`log-window.ts`), then the run's events. */
export type PageFeedEvent = RunFeedEvent | LogWindowStart

/**
 * A live feed of one agent's events.
 *
 * The contract the dashboard relies on, unchanged from the Channel it replaced: `listen` per
 * event, and `onClose` telling a clean end (the server is done — an unknown project) apart from a
 * dropped one (retry with backoff). That distinction is the whole
 * reason the feed can say "the daemon is not answering" instead of looking like a quiet agent.
 */
export interface EventChannel {
  listen(onEvent: (event: PageFeedEvent) => void): void
  onClose(onClosed: (err?: Error) => void): void
  close(): void
}

/**
 * Subscribe to an agent's events over SSE. Rejects when the subscription itself fails, which the
 * caller retries; a stream that opens and later dies closes with an error instead.
 *
 * Read with `fetch` rather than `EventSource` because `EventSource` reconnects on its own
 * schedule, which would fight the caller's backoff and erase the clean-vs-dropped distinction —
 * it reports every end as an error and retries even the ones that meant "done".
 *
 * `from`: the place in the run's log of the first line the page holds; the feed replays the lines
 * from there on. Without it, the log's end: its last turn or so.
 */
export async function openEvents(projectId: string, agentId?: string, from?: number): Promise<EventChannel> {
  const params = new URLSearchParams({ projectId, ...(agentId ? { agentId } : {}), ...(from !== undefined ? { from: String(from) } : {}) })
  const controller = new AbortController()
  const res = await fetch(`${RPC_PREFIX}/events?${params.toString()}`, { signal: controller.signal })
  if (!res.ok || !res.body) throw new Error(`could not subscribe to events (${res.status})`)

  let onEvent: ((event: PageFeedEvent) => void) | undefined
  // What comes before anyone listens: the stream is read from the moment it opens, and a server
  // that has the run's first lines already sends them at once. Dropped, the prompt went missing.
  const held: PageFeedEvent[] = []
  let onClosed: ((err?: Error) => void) | undefined
  let closed = false
  const finish = (err?: Error): void => {
    if (closed) return
    closed = true
    onClosed?.(err)
  }

  void (async () => {
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        heard()
        buffer += decoder.decode(value, { stream: true })
        // SSE frames are separated by a blank line; a partial one waits for the rest.
        let split = buffer.indexOf('\n\n')
        for (; split >= 0; split = buffer.indexOf('\n\n')) {
          const frame = buffer.slice(0, split)
          buffer = buffer.slice(split + 2)
          const data = frame
            .split('\n')
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trim())
            .join('')
          if (!data) continue
          try {
            const event = JSON.parse(data) as PageFeedEvent
            if (onEvent) onEvent(event)
            else held.push(event)
          } catch {
            // A torn frame is one lost event, not a dead feed.
          }
        }
      }
      finish() // the server ended it: a clean close
    } catch (err) {
      // An abort is our own `close()`, which is not an outage.
      finish(controller.signal.aborted ? undefined : err instanceof Error ? err : new Error(String(err)))
    }
  })()

  return {
    listen: cb => {
      onEvent = cb
      for (const event of held.splice(0)) cb(event)
    },
    onClose: cb => {
      onClosed = cb
      if (closed) cb()
    },
    close: () => {
      if (!closed) controller.abort()
      finish()
    },
  }
}
