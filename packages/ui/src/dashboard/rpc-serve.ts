import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { hostnameFromHostHeader, isLoopbackHost } from '../loopback-host.js'
import { certificateNames } from '@openagt/hooks/secure-address'
import { setDashboardContext, type DashboardContext } from '../dashboard-rpc/context.js'
import { RPC_HANDLERS, RPC_EVENT_STREAM } from '../dashboard-rpc/index.js'
import { followRunsChanged } from '../dashboard-rpc/runs-changed.js'
import { callModule } from '../dashboard-rpc/module-calls.js'
import { errorMessage } from '../error-message.js'
import { BATCH_MOST, RPC_BATCH, batchLine } from '../rpc-batch.js'
import { sendBody, takesGzip } from './compress.js'
import { constants as zlib, createGzip } from 'node:zlib'
import { somethingChanged } from './kept-reads.js'

/**
 * CSRF guard for the state-changing RPCs. A browser attaches an `Origin`
 * header to every cross-site request, so we reject any POST whose Origin is not this
 * same server (or a loopback host) — otherwise a page on `evil.com` could `fetch()` the
 * localhost dashboard and start or steer a run. An absent Origin means a non-browser caller
 * (curl, the test suite) with no ambient session to abuse, so it passes. Lives here beside
 * the mount, its only caller.
 */
export function isSameOriginRequest(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  const host = req.headers.host
  if (host && (origin === `http://${host}` || origin === `https://${host}`)) return true
  let hostname: string
  try {
    hostname = new URL(origin).hostname
  } catch {
    return false // malformed Origin: treat as cross-origin
  }
  return isLoopbackHost(hostname)
}

/**
 * The third guard: a call says its body is JSON. {@link isSameOriginRequest} lets every loopback
 * origin pass, whatever its port, so a page another program serves on this computer (an app an
 * agent previews, a dev server) is let through it. A browser sends such a page's POST without
 * asking only while its content type is one a plain form can have, and JSON is none of them:
 * with JSON it asks first, this server never says yes, and the call is not sent. So a call that
 * is not JSON is refused, and no page of another origin can make one, not even blind.
 */
export function isJsonRequest(req: IncomingMessage): boolean {
  return /^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')
}

/**
 * DNS-rebinding guard, the other half of the CSRF check above. A page on `evil.com` whose DNS
 * re-answers as `127.0.0.1` is *same-origin* with this server as far as the browser is concerned,
 * so its `fetch()` takes the passing branch of {@link isSameOriginRequest} — and every RPC behind
 * the mount, `sendStart` included, is reachable from a page the user merely visited.
 *
 * The `Host` header is what still gives the attacker away: it carries the name the browser was
 * asked for (`evil.com`), not the address it resolved to. The dashboard listens on this
 * computer's own address only, so the only `Host` a real user's browser can send is a loopback
 * one — anything else is a rebound name and is rejected. An absent `Host` is rejected too:
 * HTTP/1.1 requires it, and every browser sends it.
 *
 * The one other name let in is the secure address's (#1919), and only over its HTTPS: a rebound
 * name never gets that far, since the browser finds the certificate is for another name and
 * stops before it sends anything.
 */
export function isExpectedHost(req: IncomingMessage): boolean {
  const header = req.headers.host
  if (header === undefined || header === '') return false
  const name = hostnameFromHostHeader(header)
  return isLoopbackHost(name) || ownCertificateNames(req).includes(name)
}

/** Whether this request came to the secure address (#1919): over its HTTPS, by its name. */
export function isSecureAddressRequest(req: IncomingMessage): boolean {
  const header = req.headers.host
  return header !== undefined && ownCertificateNames(req).includes(hostnameFromHostHeader(header))
}

/** The names the certificate this request came in on is for: none for plain HTTP. */
function ownCertificateNames(req: IncomingMessage): string[] {
  const socket = req.socket as TLSSocket
  if (!socket.encrypted) return []
  return certificateNames((socket.getCertificate() as { subjectaltname?: string } | null)?.subjectaltname)
}

/** Where the dashboard's RPCs live. One prefix, so the static handler can decline it by path. */
export const RPC_PREFIX = '/_rpc'

/**
 * The module and the function a call's path names past {@link RPC_PREFIX}, `<module>/<name>`, the
 * module by its package's name, encoded as one segment (`%40openagt%2Fui-pane-files/tree`);
 * undefined for any other path, one of the dashboard's own RPCs (`<name>`) among them.
 */
export function moduleCallOf(path: string): { pkg: string; name: string } | undefined {
  const at = path.lastIndexOf('/')
  if (at <= 0 || at === path.length - 1) return undefined
  try {
    return { pkg: decodeURIComponent(path.slice(0, at)), name: decodeURIComponent(path.slice(at + 1)) }
  } catch {
    return undefined
  }
}

/**
 * The most a call's body may be, so a bad caller cannot make the daemon buffer without limit: room
 * for an image a module keeps, sent whole as base64 (`composer.images`), a third more than its bytes.
 */
const BODY_LIMIT = 6 * 1024 * 1024

/** Read a request body, bounded at {@link BODY_LIMIT}. */
async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > BODY_LIMIT) throw new Error('request body too large')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): Promise<void> {
  return sendBody(req, res, status, { 'content-type': 'application/json', 'cache-control': 'no-store' }, JSON.stringify(body))
}

/**
 * Stream an agent's events as Server-Sent Events (#405). One JSON value per `data:` line; the
 * response ending IS the clean close the client distinguishes from a dropped connection. A comment
 * line now and then says it is still there while the run writes nothing: a page that hears nothing
 * for longer takes the stream for dropped without a word (a laptop that slept, a network that
 * changed), and opens it again.
 *
 * This was a Telefunc Channel. The Channel gave serialization, reconnect and typing over a
 * WebSocket-shaped abstraction; what the dashboard actually uses is "push me lines until I go
 * away", and it brought its own reconnect-with-backoff on top (#948/#1383) because the Channel's
 * did not distinguish a dead daemon from a finished stream.
 */
async function serveEventStream(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const projectId = url.searchParams.get('projectId') ?? ''
  const agentId = url.searchParams.get('agentId') ?? undefined
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    // A proxy in front of the dashboard must not hold the lines back.
    'x-accel-buffering': 'no',
  })
  // The first line may be a while away: the headers go now.
  res.flushHeaders()
  const alive = setInterval(() => void res.write(': still\n\n'), STREAM_ALIVE_MS)
  // Heard from the start: the page can go while the source is set up.
  let gone = false
  let stop: (() => void) | undefined
  const finish = (): void => {
    if (gone) return // an aborted request says both error and close
    gone = true
    clearInterval(alive)
    stop?.()
    res.end()
  }
  req.on('close', finish)
  req.on('error', finish)
  // A page that holds lines of the run says from where: it is sent the ones from there on.
  const from = Number(url.searchParams.get('from') ?? Number.NaN)
  stop = await RPC_EVENT_STREAM(
    projectId,
    agentId,
    value => {
      res.write(`data: ${JSON.stringify(value)}\n\n`)
    },
    Number.isInteger(from) && from >= 0 ? from : undefined,
  )
  if (!stop) {
    // Nothing to stream (unknown project): end cleanly, which the client reads as "done", not
    // "lost" — the same distinction the Channel's clean-vs-errored close carried.
    clearInterval(alive)
    res.end()
    return
  }
  // A source that came up after the page left is stopped at once.
  if (gone) stop()
}

/**
 * Tell the page each time the runs of a project change (runs-changed.ts), as Server-Sent Events,
 * until it goes away: it reads them again at once. A
 * comment line now and then keeps whatever passes the page's request on from taking it for idle.
 */
function serveChangesStream(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  // Said at once: the page knows it is told from here on.
  res.write(': listening\n\n')
  const stop = followRunsChanged(change => void res.write(`data: ${JSON.stringify(change)}\n\n`))
  const alive = setInterval(() => void res.write(': still\n\n'), STREAM_ALIVE_MS)
  const finish = (): void => {
    clearInterval(alive)
    stop()
  }
  req.on('close', finish)
  res.on('close', finish)
}

/** How often a stream says it is still there when it has nothing else to say: a page that hears nothing for more than twice that opens it again (`dashboard/lib/rpc.ts`). */
const STREAM_ALIVE_MS = 25_000

/** Whether `name` is a call the mount answers: one of the dashboard's RPCs, or a module's function (`<module>/<name>`). */
function isCall(name: string): boolean {
  return moduleCallOf(name) !== undefined || RPC_HANDLERS[name] !== undefined
}

/** What the call `name` answers with `args`, as the status and body of a request of its own: its return value, or why there is none. */
async function answer(name: string, args: unknown[]): Promise<{ status: number; body: { ret?: unknown; error?: string } }> {
  const moduleCall = moduleCallOf(name)
  const handler = moduleCall ? undefined : RPC_HANDLERS[name]
  if (!moduleCall && !handler) return { status: 404, body: { error: `no such RPC: ${name}` } }
  // One of the dashboard's that changes something (a module's says so of itself, `module-host.ts`): no answer read before it stands in for a fresh one, while it works nor after.
  const changes = !moduleCall && !/^on[A-Z]/.test(name)
  if (changes) somethingChanged()
  try {
    // A module's function, with the module and the function the path says, in the project sent first.
    const ret = moduleCall ? await callModule(args[0] as string | null, moduleCall.pkg, moduleCall.name, args[1]) : await handler!(...(args as never[]))
    return { status: 200, body: { ret } }
  } catch (err) {
    // An RPC that throws is a failed call, not a dead daemon: answered, and the daemon stays up.
    return { status: 500, body: { error: errorMessage(err) } }
  } finally {
    if (changes) somethingChanged()
  }
}

/**
 * Answer the calls a page asked together (`rpc-batch.ts`), sent `[[name, args], ...]`: all asked at
 * once, each answered on a line of its own the moment it is ready, with the time it took here,
 * gzipped for a browser that takes it and flushed line by line, so the page has each answer as soon
 * as one sent alone would have come.
 */
async function serveBatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isJsonRequest(req)) return sendJson(req, res, 415, { error: 'a call is sent as application/json' })
  const sent = JSON.parse((await readBody(req)) || '[]') as unknown
  const calls = Array.isArray(sent) ? sent : []
  const wellFormed = (call: unknown): call is [string, unknown[]] => Array.isArray(call) && typeof call[0] === 'string' && Array.isArray(call[1])
  if (!Array.isArray(sent) || calls.length > BATCH_MOST || !calls.every(wellFormed)) {
    return sendJson(req, res, 400, { error: `a batch is a JSON array of at most ${BATCH_MOST} [name, arguments] pairs` })
  }
  const zipped = takesGzip(req)
  res.writeHead(200, {
    'content-type': 'application/x-ndjson',
    'cache-control': 'no-store',
    // A proxy in front of the dashboard must not hold the lines back.
    'x-accel-buffering': 'no',
    vary: 'accept-encoding',
    ...(zipped ? { 'content-encoding': 'gzip' } : {}),
  })
  const gzip = zipped ? createGzip() : undefined
  gzip?.pipe(res)
  const write = (line: string): void => {
    if (res.destroyed) return
    if (!gzip) return void res.write(line)
    gzip.write(line)
    gzip.flush(zlib.Z_SYNC_FLUSH)
  }
  const asked = performance.now()
  await Promise.all(
    calls.map(async ([name, args], at) => {
      const { status, body } = await answer(name, args)
      write(batchLine({ at, status, ms: Math.round(performance.now() - asked), body: JSON.stringify(body) }))
    }),
  )
  if (gzip) gzip.end()
  else res.end()
}

/**
 * Mount the dashboard's RPC surface (#405) on the daemon's `node:http` server: `POST /_rpc/<name>`
 * for the calls, `POST /_rpc/<module>/<name>` for a module's functions (`@openagt/hooks/rpc`), sent
 * `[projectId, input]`, `GET /_rpc/events` for the live stream, `GET /_rpc/changes` for when to
 * read the runs again. It runs in the daemon process, so `sendStart` reaches the daemon's own
 * `startAgent` through the wired {@link DashboardContext}.
 *
 * Cross-origin POSTs are rejected (CSRF: a page on evil.com must not steer or start a session), as
 * are requests carrying someone else's `Host` (DNS rebinding: the same page must not reach us by
 * pointing its own name at `127.0.0.1`). Returns whether the request was the RPC surface's.
 *
 * This replaced Telefunc (F3), which required a build-time transform over every `.telefunc.ts`
 * file, a registration table pinning each RPC to the client-baked key of the *dashboard* source
 * path it was re-exported from, and a request-context indirection for wiring that never varied
 * per request. What it bought over this was type-safety across a package boundary that A7 removed.
 */
export function makeRpcMount(context: DashboardContext): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  setDashboardContext(context)
  return async (req, res) => {
    // A fixed base, like every other request parse here: only the path and the query are read,
    // and a request carrying an empty or malformed `Host` made this throw — outside the handler's
    // own try, so the daemon died of the unhandled rejection rather than answering the request.
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== RPC_PREFIX && !url.pathname.startsWith(`${RPC_PREFIX}/`)) return false
    if (!isSameOriginRequest(req)) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('cross-origin request forbidden')
      return true
    }
    if (!isExpectedHost(req)) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('unexpected Host header')
      return true
    }

    const name = url.pathname.slice(RPC_PREFIX.length + 1)
    try {
      if (req.method === 'GET' && name === 'events') {
        await serveEventStream(req, res, url)
        return true
      }
      if (req.method === 'GET' && name === 'changes') {
        serveChangesStream(req, res)
        return true
      }
      if (req.method === 'POST' && name === RPC_BATCH) {
        await serveBatch(req, res)
        return true
      }
      if (req.method !== 'POST' || !isCall(name)) {
        await sendJson(req, res, 404, { error: `no such RPC: ${name}` })
        return true
      }
      if (!isJsonRequest(req)) {
        await sendJson(req, res, 415, { error: 'a call is sent as application/json' })
        return true
      }
      const raw = await readBody(req)
      const args: unknown[] = raw ? (JSON.parse(raw) as unknown[]) : []
      if (!Array.isArray(args)) {
        await sendJson(req, res, 400, { error: 'the request body must be a JSON array of arguments' })
        return true
      }
      const { status, body } = await answer(name, args)
      await sendJson(req, res, status, body)
    } catch (err) {
      // An RPC that throws is a failed call, not a dead daemon: answer it and stay up. Without
      // this a rejected promise inside the mount became an unhandled rejection. A body left
      // unread (one past the bound) ends the connection with the answer: what is left of it is
      // no next request, and a connection kept for one would stay open waiting for it.
      if (!res.headersSent) {
        if (!req.complete) res.setHeader('connection', 'close')
        await sendJson(req, res, 500, { error: errorMessage(err) })
      } else res.end()
    }
    return true
  }
}
