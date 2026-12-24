import type { RunFeedEvent } from '@openagt/hooks'
import type { LogWindowStart } from '../../src/client.js'
import { signedOutByServer } from './team.js'
import { BUILD_HEADER, heardBuild } from './build-watch.js'
import { BATCH_MOST, RPC_BATCH, parseBatchLine } from '../../src/rpc-batch.js'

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
/** {@link Unreachable} in words, where a press says it: what happened, the likely reason, and what to do, as the shell's banner words it. */
export const UNREACHABLE_SAID = 'Can’t reach OpenAgent: it may be restarting. Try again in a moment.'

export class Unreachable extends Error {
  /** `byGateway`: a gateway in front of OpenAgent answered in its place ({@link gatewayOnly}), so the network is up and OpenAgent is not. */
  constructor(readonly byGateway = false) {
    super(UNREACHABLE_SAID)
    this.name = 'Unreachable'
  }
}

/** Whether `err` is {@link Unreachable}: by its name, as a module's bundle has the class of its own copy. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof Error && err.name === 'Unreachable'
}

/**
 * `call` until it reaches OpenAgent: one that never did (OpenAgent restarts for an update, the
 * network is down a moment) is made again every `everyMs`, for up to `forMs`; then, or on any other
 * failure, it fails as it did. For what must go out once the person sent it, a message.
 */
export async function untilReached<T>(call: () => Promise<T>, { everyMs = 2_000, forMs = 120_000, offline = true }: { everyMs?: number; forMs?: number; offline?: boolean } = {}): Promise<T> {
  const deadline = Date.now() + forMs
  for (;;) {
    try {
      return await call()
    } catch (err) {
      // `offline` false: a device that is offline is not waited for, as nothing says when it is back.
      if (!isUnreachable(err) || Date.now() + everyMs > deadline || (!offline && navigator.onLine === false)) throw err
      await new Promise(resolve => setTimeout(resolve, everyMs))
    }
  }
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
      // Something other than the mount answered: an error page, a guard's plain words.
      answer = {}
    }
    // Signed out of a shared machine meanwhile: the page starts again, at the sign-in.
    if (status === 401) signedOutByServer()
    if (!ok) throw new Error(answer.error ?? notAnswered(status))
    return answer.ret
  }
  return call as (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>
}

/**
 * Why a call has no answer, in words, when what refused it said none: the mount always says why, so
 * this is something else in OpenAgent's place (a guard, an error page). Never the call's name, which
 * is the code's (`%40openagt%2Ftickets/list`), not the person's.
 */
function notAnswered(status: number): string {
  if (status === 404) return `OpenAgent does not know this request: reload the page (${status})`
  if (status >= 500) return `OpenAgent ran into an error (${status})`
  return `OpenAgent refused the request (${status})`
}

/**
 * Whether an answer is a gateway's in front of OpenAgent saying OpenAgent is not there (Tailscale
 * Serve, a dev server's proxy, as OpenAgent restarts for an update): a 502, 503 or 504 that does not
 * carry the build every answer of OpenAgent's says ({@link BUILD_HEADER}). It is no answer of
 * OpenAgent's: the read keeps what it showed and asks again ({@link Unreachable}).
 */
function gatewayOnly(res: Response): boolean {
  return (res.status === 502 || res.status === 503 || res.status === 504) && !res.headers.has(BUILD_HEADER)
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

/**
 * The most a call that changes something may send to go with `keepalive`, so that leaving the page,
 * a reload or a closed tab never cancels it: the browser keeps 64 KiB for all such requests at once.
 */
const KEEPALIVE_MOST = 32 * 1024

/**
 * How long a call that changes something is made again for while OpenAgent cannot be reached
 * (#3097): a press that meets OpenAgent restarting for an update, some ten to twenty-five seconds,
 * is done once it is back, its button busy until then, in place of an error the person answers by
 * pressing again. No longer than a person waits on a button: then it says {@link UNREACHABLE_SAID}.
 * A call that reached OpenAgent as it went away may be done twice, as it is when pressed again.
 */
export const CHANGE_BACK_MS = 30_000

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
 * asked after it starts is asked anew as well, so none is answered from before the change. A change
 * that does not reach OpenAgent is made again for {@link CHANGE_BACK_MS}.
 */
function asked(name: string, body: string, signal: AbortSignal | undefined): Promise<Answered> {
  if (!onlyReads(name)) {
    reading.clear()
    changes++
    return untilReached(() => send(name, body, signal, true), { forMs: CHANGE_BACK_MS, offline: false })
  }
  if (signal !== undefined) return send(name, body, signal)
  const key = `${name}\n${body}`
  const already = reading.get(key)
  if (already) return already
  const sending = sendRead(name, body).finally(() => {
    if (reading.get(key) === sending) reading.delete(key)
  })
  reading.set(key, sending)
  return sending
}

/**
 * How long a read may go unanswered before it is given up as OpenAgent not answering: more than
 * twice the longest read that waits for a change (25 s). A request sent on a connection that went
 * away without a word (a laptop that slept, a network that changed) is never answered nor refused,
 * and a read waiting on it stopped its poll for good: every later ask of it waits for that one.
 */
export const READ_MOST_MS = 60_000

/** A signal that ends after {@link READ_MOST_MS}, and the way to let it go once the read is answered. */
function readDeadline(): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), READ_MOST_MS)
  return { signal: controller.signal, done: () => clearTimeout(timer) }
}

/** Send one call; `change`, one that changes something, which goes on to OpenAgent when the page is left (a message sent, say). A read no caller gives up on itself is given up after {@link READ_MOST_MS}. */
async function send(name: string, body: string, signal: AbortSignal | undefined, change = false): Promise<Answered> {
  const deadline = !change && signal === undefined ? readDeadline() : undefined
  try {
    const res = await fetch(`${RPC_PREFIX}/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: signal ?? deadline?.signal ?? null,
      ...(change && new TextEncoder().encode(body).byteLength <= KEEPALIVE_MOST ? { keepalive: true } : {}),
    }).catch((err: unknown) => {
      // Given up on by the caller: theirs to tell. Else the request never reached OpenAgent.
      if (signal?.aborted) throw err
      throw new Unreachable()
    })
    if (gatewayOnly(res)) {
      // Its body let go, so the connection is free for the next.
      await res.body?.cancel().catch(() => {})
      throw new Unreachable(true)
    }
    heard()
    heardBuild(res.headers.get(BUILD_HEADER))
    // A non-JSON body means something other than the mount answered (a proxy, an error page), and
    // reporting "unexpected token <" from deep in a component is how that used to surface.
    const text = await res.text().catch((err: unknown) => {
      if (signal?.aborted) throw err
      throw new Unreachable()
    })
    return { status: res.status, ok: res.ok, text }
  } finally {
    deadline?.done()
  }
}

/** A read waiting to be sent with the others asked in the same task. */
interface Together {
  name: string
  body: string
  answered: (answer: Answered) => void
  failed: (err: unknown) => void
}

/** The reads asked in this task, sent together once it is done. */
let together: Together[] | undefined

/**
 * Where a person turns the batches off, to see each call on its own in the browser's network panel
 * (`localStorage.setItem('openagent:calls-each', '1')`): a test that stands in for one call does.
 */
const EACH_ALONE = 'openagent:calls-each'

function eachAlone(): boolean {
  try {
    return localStorage.getItem(EACH_ALONE) === '1'
  } catch {
    return false
  }
}

/**
 * Send a read with the others asked in the same task (`rpc-batch.ts`): the parts of a page that
 * mount together ask together, in one request rather than one each. A read asked alone is sent as
 * it always was.
 */
function sendRead(name: string, body: string): Promise<Answered> {
  if (eachAlone()) return send(name, body, undefined)
  return new Promise<Answered>((answered, failed) => {
    if (!together) {
      together = []
      queueMicrotask(sendTogether)
    }
    together.push({ name, body, answered, failed })
  })
}

function sendTogether(): void {
  const asked = together ?? []
  together = undefined
  for (let from = 0; from < asked.length; from += BATCH_MOST) {
    const calls = asked.slice(from, from + BATCH_MOST)
    const [one] = calls
    if (calls.length === 1 && one) void send(one.name, one.body, undefined).then(one.answered, one.failed)
    else void sendBatch(calls)
  }
}

/**
 * Send `calls` as one request, and hand each its answer the moment its line comes: the daemon
 * answers each as soon as it is ready, in any order. Refused whole (signed out, say), each is
 * answered as the request was; the answers that never come are OpenAgent not answering.
 */
async function sendBatch(calls: readonly Together[]): Promise<void> {
  const left = new Map(calls.map((call, at) => [at, call]))
  const failAll = () => {
    for (const call of left.values()) call.failed(new Unreachable())
  }
  // The answers that have not come by then are OpenAgent not answering: they are asked again.
  const deadline = readDeadline()
  try {
    // The names in the address too, so the network panel says what a batch asked.
    const res = await fetch(`${RPC_PREFIX}/${RPC_BATCH}?${calls.map(call => call.name).join('&')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `[${calls.map(call => `[${JSON.stringify(call.name)},${call.body}]`).join(',')}]`,
      signal: deadline.signal,
    })
    // Not OpenAgent's answer: each call is told below that OpenAgent did not answer.
    if (gatewayOnly(res)) {
      await res.body?.cancel().catch(() => {})
      return void failAll()
    }
    heard()
    heardBuild(res.headers.get(BUILD_HEADER))
    if (!res.ok || !res.body) {
      const text = await res.text()
      for (const call of left.values()) call.answered({ status: res.status, ok: res.ok, text })
      return
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      heard()
      buffer += decoder.decode(value, { stream: true })
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        const line = parseBatchLine(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
        const call = line && left.get(line.at)
        if (!line || !call) continue
        left.delete(line.at)
        call.answered({ status: line.status, ok: line.status >= 200 && line.status < 300, text: line.body })
      }
    }
  } catch {
    // Not sent, or cut on its way back, or not answered in time: what did not come is told below.
  } finally {
    deadline.done()
  }
  failAll()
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
 * How long a stream of a run's events may say nothing before it is taken for dropped: more than
 * twice the 25 s the daemon says it is still there in (`src/dashboard/rpc-serve.ts`). A connection
 * that went away without a word (a laptop that slept, a network that changed, a gateway that let
 * it go) never ends nor fails: the page waited on it for good, "Working for 22m" over a run long done.
 */
export const STREAM_SILENT_MS = 60_000

/**
 * Subscribe to an agent's events over SSE. Rejects when the subscription itself fails, which the
 * caller retries; a stream that opens and later dies closes with an error instead. One that is not
 * answered, or then says nothing, for {@link STREAM_SILENT_MS} is dropped as one that died.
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
  // Heard nothing for too long: given up as dropped, never as the caller's own close. Before the
  // answer, its request is let go; after, the stream too, closed as one that died.
  let silent = false
  let giveUp = (): void => controller.abort()
  let quiet: ReturnType<typeof setTimeout> | undefined
  const heardNow = (): void => {
    clearTimeout(quiet)
    quiet = setTimeout(() => {
      silent = true
      giveUp()
    }, STREAM_SILENT_MS)
  }
  heardNow()
  const res = await fetch(`${RPC_PREFIX}/events?${params.toString()}`, { signal: controller.signal }).catch((err: unknown) => {
    clearTimeout(quiet)
    throw silent ? new Error('the events stream did not answer') : err
  })
  if (!res.ok || !res.body) {
    clearTimeout(quiet)
    throw new Error(`could not subscribe to events (${res.status})`)
  }
  const reader = res.body.getReader()

  let onEvent: ((event: PageFeedEvent) => void) | undefined
  // What comes before anyone listens: the stream is read from the moment it opens, and a server
  // that has the run's first lines already sends them at once. Dropped, the prompt went missing.
  const held: PageFeedEvent[] = []
  let onClosed: ((err?: Error) => void) | undefined
  let closed = false
  const finish = (err?: Error): void => {
    clearTimeout(quiet)
    if (closed) return
    closed = true
    onClosed?.(err)
  }
  giveUp = () => {
    controller.abort()
    void reader.cancel().catch(() => {})
    finish(new Error('the events stream went silent'))
  }
  heardNow()

  void (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        heard()
        heardNow()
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
      // An abort is our own `close()`, which is not an outage (one for a stream gone silent closed it already).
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
