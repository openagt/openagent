import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { PROJECTS } from '@openagt/plugins'
import { isSessionId } from '../record.js'
import { sessionsOf } from '../engine/sessions-of.js'
import type { AppContext, AppRoute } from '@openagt/ui/plugin'
import { NO_PROJECT } from './module-sessions.js'
import { SCREEN_ROUTE, type ScreenCall } from './screen-address.js'

/**
 * A session's live screen, for whoever watches the session on this computer's dashboard. A `screen` line
 * in the session's diary names where the screen answers, on this computer's loopback. That address is
 * reached by nothing but this OpenAgent, which passes on two calls and no other:
 *
 * - `GET  /_screen/stream?project=<id>&session=<id>`: what the screen shows, as the screen's own bytes.
 * - `POST /_screen/input?project=<id>&session=<id>`: what the person did on it, as JSON.
 *
 * What a screen answers is written by whatever the agent ran. So it is never a page here: the bytes are answered as bytes no
 * browser renders or runs, and the answer to an input is its status alone. What draws the screen
 * is this OpenAgent's own.
 *
 * Only the dashboard's own page may ask, not the address bar either: a watched screen makes the
 * computer draw pictures, and one opened there is a download with no end.
 */
export function screenRoute(now: () => number = Date.now): AppRoute {
  const known = keptScreens(now)
  return {
    path: SCREEN_ROUTE,
    pageOnly: true,
    async handle(req, res, app) {
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
      const call = screenCallOf(pathname)
      if (!call) return end(res, 404, 'not found')
      const projectId = searchParams.get('project')
      const sessionId = searchParams.get('session')
      if (!projectId || !sessionId) return end(res, 400, 'missing project or session')
      if (!isSessionId(sessionId)) return end(res, 400, 'not a session')
      return passToScreen(req, res, call, await known(`${projectId}\n${sessionId}`, () => screenOf(app, projectId, sessionId)).catch(() => undefined))
    },
  }
}

/** Where the live screen of a session on this computer answers; nothing when it has none, or its project is not on the list. */
async function screenOf({ plugins, settings }: Pick<AppContext, 'plugins' | 'settings'>, projectId: string, sessionId: string): Promise<string | undefined> {
  if (projectId === NO_PROJECT) return sessionsOf(plugins).screen({ id: sessionId })
  const project = (await settings.get(PROJECTS)).find(record => record.id === projectId)
  return project && sessionsOf(plugins).screen({ id: sessionId, project: { id: project.id, dir: project.path } })
}

/** The most an input may be: a text the person pasted, which their browser cuts at 32,768 characters, however many bytes each takes. */
const MAX_INPUT = 256 * 1024
/** How long a screen gets to take an input. */
const INPUT_TIMEOUT_MS = 15_000

/** The headers of every answer: bytes, kept by nobody, that no browser takes for a page or runs. */
const INERT = {
  'content-type': 'application/octet-stream',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "sandbox; default-src 'none'",
}

/** The call a path names, when it names one. */
function screenCallOf(pathname: string): ScreenCall | undefined {
  const rest = pathname.slice(SCREEN_ROUTE.length + 1)
  return pathname.startsWith(`${SCREEN_ROUTE}/`) && (rest === 'stream' || rest === 'input') ? rest : undefined
}

/**
 * The address one call to a screen goes to. Only a screen on this computer's own loopback is
 * called, at its own two paths: the line that names it was written by whatever the agent ran.
 */
export function screenCallAddress(screen: string, call: ScreenCall): string | undefined {
  let at: URL
  try {
    at = new URL(screen)
  } catch {
    return undefined
  }
  if (at.protocol !== 'http:' || at.hostname !== '127.0.0.1' || !at.port || at.pathname !== '/') return undefined
  return `http://127.0.0.1:${at.port}/${call}${at.search}`
}

/** How long a screen found is kept: a person's clicks come in bursts, and each would read the whole diary. */
const KEPT_MS = 2_000

/**
 * Where each session's screen answers, looked for at most once in a while, and once for all who ask
 * at the same moment: it changes only when a browser opens or closes. Only a screen that is there is
 * kept: an ask that found none is asked again, and keeps nothing.
 */
function keptScreens(now: () => number): (session: string, find: () => Promise<string | undefined>) => Promise<string | undefined> {
  const answers = new Map<string, { screen: Promise<string | undefined>; until: number }>()
  return (session, find) => {
    const answer = answers.get(session)
    if (answer && answer.until > now()) return answer.screen
    for (const [old, { until }] of answers) if (until <= now()) answers.delete(old)
    const screen = find()
    answers.set(session, { screen, until: now() + KEPT_MS })
    const drop = (): void => {
      if (answers.get(session)?.screen === screen) answers.delete(session)
    }
    void screen.then(found => (found === undefined ? drop() : undefined), drop)
    return screen
  }
}

/** Pass one call on to the screen at `screen`, on this computer; a 404 when there is none. */
async function passToScreen(req: IncomingMessage, res: ServerResponse, call: ScreenCall, screen: string | undefined): Promise<void> {
  const at = screen === undefined ? undefined : screenCallAddress(screen, call)
  if (at === undefined) return end(res, 404, 'no screen')
  await pass(req, res, call, init => fetch(at, { ...init, redirect: 'error' }))
}

interface PassedCall {
  method: string
  headers: Record<string, string>
  body?: string
  signal: AbortSignal
}

/** Make the call with `ask`, and answer what it came to: a stream as inert bytes, an input as its status alone. */
async function pass(req: IncomingMessage, res: ServerResponse, call: ScreenCall, ask: (init: PassedCall) => Promise<Response>): Promise<void> {
  const method = call === 'stream' ? 'GET' : 'POST'
  if (req.method !== method) return end(res, 405, 'method not allowed', { allow: method })
  // Whoever asked going away ends the call: a screen nobody watches is asked for nothing.
  const gone = new AbortController()
  res.once('close', () => gone.abort())

  if (call === 'input') {
    let body: unknown
    try {
      body = await readJsonBody(req, MAX_INPUT)
    } catch {
      return end(res, 400, 'invalid request body')
    }
    const answer = await ask({
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([gone.signal, AbortSignal.timeout(INPUT_TIMEOUT_MS)]),
    }).catch(() => undefined)
    void answer?.body?.cancel().catch(() => {})
    if (!answer) return end(res, 502, 'the screen did not answer')
    if (answer.status === 404) return end(res, 404, 'no screen')
    return end(res, answer.ok ? 204 : answer.status === 400 ? 400 : 502, '')
  }

  const answer = await ask({ method, headers: {}, signal: gone.signal }).catch(() => undefined)
  if (res.destroyed) return void answer?.body?.cancel().catch(() => {})
  if (!answer?.ok || !answer.body) {
    void answer?.body?.cancel().catch(() => {})
    return end(res, answer?.status === 404 ? 404 : 502, answer?.status === 404 ? 'no screen' : 'the screen did not answer')
  }
  res.writeHead(200, INERT)
  // The first picture may be a while away: the headers go now.
  res.flushHeaders()
  const bytes = Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream<Uint8Array>)
  // A screen that went away mid-stream ends the answer, so the watcher asks again instead of waiting for ever.
  bytes.once('error', () => res.destroy())
  bytes.pipe(res)
}

/** Answer with a plain-text status line. */
function end(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'text/plain', ...headers })
  res.end(message)
}

/** Read a JSON body, refusing anything past the cap rather than buffering it. Rejects for one past it, or that is no JSON. */
function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('body must be JSON'))
      }
    })
    req.on('error', () => reject(new Error('read failed')))
  })
}
