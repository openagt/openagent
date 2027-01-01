import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { hostnameFromHostHeader, isLoopbackHost } from '../loopback-host.js'
import { certificateNames } from '@openagt/local-data/secure-address'
import type { DashboardContext } from '../dashboard-rpc/context.js'
import { RPC_HANDLERS, callRpc } from '../dashboard-rpc/index.js'
import { followChanges } from '../dashboard-rpc/changes.js'
import { callModule } from '../dashboard-rpc/module-calls.js'
import { errorMessage } from '../error-message.js'
import { CALL_HEADER } from '../build-header.js'
import { BATCH_MOST, RPC_BATCH, batchLine } from '../rpc-batch.js'
import { sendBody, takesGzip } from './compress.js'
import { constants as zlib, createGzip } from 'node:zlib'

/**
 * CSRF guard for the state-changing RPCs. A browser attaches an `Origin`
 * header to every cross-site request, so we reject any POST whose Origin is not this
 * same server — otherwise a page on `evil.com` could `fetch()` the localhost dashboard and start or
 * steer a session, and so could a page another program serves on this computer: an app an agent made,
 * on another port of `localhost` or another address of this computer's. An
 * absent Origin means a non-browser caller (curl, the test suite) with no ambient session to abuse,
 * so it passes. Lives here beside the mount, its only caller.
 */
export function isSameOriginRequest(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  const host = req.headers.host
  return host !== undefined && (origin === `http://${host}` || origin === `https://${host}`)
}

/**
 * The third guard: a call says its body is JSON. A browser sends another origin's POST without
 * asking only while its content type is one a plain form can have, and JSON is none of them:
 * with JSON it asks first, this server never says yes, and the call is not sent. So a call that
 * is not JSON is refused, and no page of another origin can make one, not even from a browser that
 * says no Origin.
 */
export function isJsonRequest(req: IncomingMessage): boolean {
  return /^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')
}

/**
 * DNS-rebinding guard, the other half of the CSRF check above. A page on `evil.com` whose DNS
 * re-answers as `127.0.0.1` is *same-origin* with this server as far as the browser is concerned,
 * so its `fetch()` takes the passing branch of {@link isSameOriginRequest} — and every RPC behind
 * the mount, a session's start included, is reachable from a page the user merely visited.
 *
 * The `Host` header is what still gives the attacker away: it carries the name the browser was
 * asked for (`evil.com`), not the address it resolved to. The dashboard listens on this
 * computer's own address only, so the only `Host` a real user's browser can send is a loopback
 * one — anything else is a rebound name and is rejected. An absent `Host` is rejected too:
 * HTTP/1.1 requires it, and every browser sends it.
 *
 * The one other name let in is the secure address's, and only over its HTTPS: a rebound
 * name never gets that far, since the browser finds the certificate is for another name and
 * stops before it sends anything.
 */
export function isExpectedHost(req: IncomingMessage): boolean {
  const header = req.headers.host
  if (header === undefined || header === '') return false
  const name = hostnameFromHostHeader(header)
  return isLoopbackHost(name) || ownCertificateNames(req).includes(name)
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
 * The most a call's body may be, so a bad caller cannot make OpenAgent buffer without limit: room
 * for an image a message goes with, sent whole as base64, a third more than its bytes.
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
 * Tell the page each time what it shows changes (changes.ts), as Server-Sent Events,
 * until it goes away: it reads them again at once. A
 * comment line now and then keeps whatever passes the page's request on from taking it for idle.
 */
function serveChangesStream(ctx: DashboardContext, req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  // Said at once: the page knows it is told from here on.
  res.write(': listening\n\n')
  const stop = followChanges(ctx.app, change => void res.write(`data: ${JSON.stringify(change)}\n\n`))
  const alive = setInterval(() => void res.write(': still\n\n'), STREAM_ALIVE_MS)
  const finish = (): void => {
    clearInterval(alive)
    stop()
  }
  req.on('close', finish)
  res.on('close', finish)
}

/** How often the changes stream says it is still there when it has nothing else to say. */
const STREAM_ALIVE_MS = 25_000

/** Whether `name` is a call the mount answers: one of the dashboard's RPCs, or a module's function (`<module>/<name>`). */
function isCall(name: string): boolean {
  return moduleCallOf(name) !== undefined || RPC_HANDLERS[name] !== undefined
}

/** What the call `name` answers with `args`, as the status and body of a request of its own: its return value, or why there is none. */
async function answer(ctx: DashboardContext, name: string, args: unknown[]): Promise<{ status: number; body: { ret?: unknown; error?: string } }> {
  const moduleCall = moduleCallOf(name)
  if (!moduleCall && !RPC_HANDLERS[name]) return { status: 404, body: { error: `no such RPC: ${name}` } }
  try {
    // A module's function, with the module and the function the path says, in the project sent first.
    const ret = moduleCall ? await callModule(ctx, args[0] as string | null, moduleCall.pkg, moduleCall.name, args[1]) : await callRpc(ctx, name, args)
    return { status: 200, body: { ret } }
  } catch (err) {
    // An RPC that throws is a failed call, not a dead OpenAgent: answered, and OpenAgent stays up.
    return { status: 500, body: { error: errorMessage(err) } }
  }
}

/** How long a change's answer is kept for the page that asks again: past the time a page does so (`CHANGE_BACK_MS`). */
const ANSWER_KEPT_MS = 2 * 60_000

/** The answers of the changes made of late, on their way ones too, by the call and the name its page gave it ({@link CALL_HEADER}). */
const changed = new Map<string, ReturnType<typeof answer>>()

/** What `change` answers, made once under `key`: asked again, because its answer never reached the page, it is not made again. */
function once(key: string, change: () => ReturnType<typeof answer>): ReturnType<typeof answer> {
  const made = changed.get(key)
  if (made) return made
  const making = change()
  changed.set(key, making)
  void making.then(() => setTimeout(() => changed.delete(key), ANSWER_KEPT_MS).unref())
  return making
}

/** The changes under way whose page has no answer yet. */
const unanswered = new Set<Promise<void>>()

/** How long OpenAgent, as it stops, waits for them at most. */
const LAST_ANSWERS_MS = 5_000

/**
 * Once every change under way is answered, {@link LAST_ANSWERS_MS} at most. Waited for before the connections are cut:
 * a page whose answer never came asks the next OpenAgent, which knows nothing of the change and would make it again.
 */
export async function changesAnswered(): Promise<void> {
  await Promise.race([Promise.allSettled([...unanswered]), new Promise(resolve => setTimeout(resolve, LAST_ANSWERS_MS).unref())])
}

/**
 * Answer the calls a page asked together (`rpc-batch.ts`), sent `[[name, args], ...]`: all asked at
 * once, each answered on a line of its own the moment it is ready, with the time it took here,
 * gzipped for a browser that takes it and flushed line by line, so the page has each answer as soon
 * as one sent alone would have come.
 */
async function serveBatch(ctx: DashboardContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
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
      const { status, body } = await answer(ctx, name, args)
      write(batchLine({ at, status, ms: Math.round(performance.now() - asked), body: JSON.stringify(body) }))
    }),
  )
  if (gzip) gzip.end()
  else res.end()
}

/**
 * Mount the dashboard's RPC surface (#405) on OpenAgent's `node:http` server: `POST /_rpc/<name>`
 * for the calls, `POST /_rpc/<module>/<name>` for a module's functions (`@openagt/ui/rpc`), sent
 * `[projectId, input]`, `GET /_rpc/changes` for when to
 * read the sessions again. It runs in OpenAgent's process, and acts through
 * `context`.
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
  return async (req, res) => {
    // A fixed base, like every other request parse here: only the path and the query are read,
    // and a request carrying an empty or malformed `Host` made this throw — outside the handler's
    // own try, so OpenAgent died of the unhandled rejection rather than answering the request.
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
      if (req.method === 'GET' && name === 'changes') {
        serveChangesStream(context, req, res)
        return true
      }
      if (req.method === 'POST' && name === RPC_BATCH) {
        await serveBatch(context, req, res)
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
      const change = req.headers[CALL_HEADER]
      const answered = typeof change === 'string' ? once(`${name} ${change}`, () => answer(context, name, args)) : answer(context, name, args)
      const sent = answered.then(({ status, body }) => sendJson(req, res, status, body))
      if (typeof change === 'string') unanswered.add(sent)
      await sent.finally(() => unanswered.delete(sent))
    } catch (err) {
      // An RPC that throws is a failed call, not a dead OpenAgent: answer it and stay up. Without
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
