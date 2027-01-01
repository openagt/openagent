import { randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname } from 'node:path'
import { activePage, connectCdp, listPages, type CdpSession, type PageTarget } from './cdp.js'
import { launchChrome, type Chrome } from './chrome.js'
import { consoleLog, errorsNote, heardOnce, listenToConsole, printConsole, went, type Said } from './console.js'
import { click, cursorAt, navigate, PageError, press, readPage, runScript, screenshot, selectionIn, settle, typeInto } from './page.js'
import { inputCalls, stepHistory, type ScreenInput } from './screen.js'
import { CURSORS, MAX_SELECTION, MAX_TITLE, MAX_URL } from './stream.js'
import { screenWatchers } from './watchers.js'

/**
 * The browser's own process: started by the first `open`, it keeps Chrome, the page connection
 * and the screen, and takes the agent's commands over loopback HTTP. Two tokens, and anything
 * that carries neither is refused: the one the state file holds, which the command reads, runs
 * the agent's commands; the one the screen's address holds lets a person watch (`/stream`) and
 * click and type (`/input`), and nothing else, so whoever reads a session's diary never holds what
 * runs a command.
 *
 * The screen is a stream of pictures and of what the address bar says (stream.ts), made only
 * while someone watches: Chrome draws no picture for nobody, and a page that stands still sends
 * none. What each watcher is told, and when, is watchers.ts's.
 *
 * The page's console (console.ts) is kept from the browser's start, watched or not: the newest
 * lines, for the agent's `console` command and for the stream, where a watcher gets the kept
 * lines as it joins and each new one as it is said. So who watches also reads what the pages
 * logged before they came: they can click and type in the browser, which is more. A page that
 * logs more in a second than a page has to say is no longer listened to, until it goes to
 * another address.
 *
 * It ends, closing Chrome, on the first of: `browser close`; the diary's file going away (the
 * session's checkout reclaimed); nothing using it for `idleMs`; Chrome exiting. The session it belongs to
 * ending does not end it: a browser is a page a person looks at and clicks in, and the session
 * finishing is when they want it most, so it stays {@link AFTER_SESSION_MS} longer, and longer than
 * that while someone still watches. Using it is a command, a person's click, and a person
 * watching: a browser on someone's screen is not unused.
 */

/** What the state file holds, for the command to find this process. */
export interface HostState {
  pid: number
  port: number
  token: string
}

export interface HostOptions {
  chromePath: string
  stateFile: string
  /** The session's diary, from `AGENT_DIARY`; absent outside a session, and then no screen line is written. */
  diary?: string
  idleMs: number
}

/** A command the agent sent, as the CLI forwards it. */
export interface HostCommand {
  name: 'open' | 'read' | 'click' | 'type' | 'press' | 'screenshot' | 'eval' | 'console' | 'close'
  args: string[]
}

export type HostAnswer = { ok: true; output: string; png?: string } | { ok: false; reason: string }

/**
 * The screen line a diary gets: where the live view is, and what it showed then. Written with
 * `at`, its time, as every diary line is. `ended` says the browser has closed; `until` says it
 * outlives its session, up to that time, so whoever reads the diary keeps showing the live view that
 * long. A reader shows no row for either.
 */
export interface ScreenLine {
  kind: 'screen'
  url: string
  label: string
  ended?: true
  until?: string
}

/** How long the address in a screen's line may be: one line of a chat, on a phone too. */
const ADDRESS_MAX = 56

/**
 * The address as the chat's one line says it: without its scheme, without its query (a `?…` stands
 * for it), and cut in the middle when it is still longer than a line. A row of a chat is read at a
 * glance, and a search page's address is three hundred characters of it — which wrapped over five
 * lines of the chat where the page the agent opened should have been one.
 */
export function shortAddress(url: string): string {
  let short = url
  try {
    const at = new URL(url)
    // Only the two kinds the browser opens are taken apart; anything else is its own text.
    if (at.protocol === 'http:' || at.protocol === 'https:') {
      const path = at.pathname === '/' ? '' : at.pathname.replace(/\/$/, '')
      short = `${at.host}${path}${at.search ? '?…' : at.hash ? '#…' : ''}`
    }
  } catch {
    // Not an address this can read: its own text, cut like any other.
  }
  if (short.length <= ADDRESS_MAX) return short
  const head = Math.ceil((ADDRESS_MAX - 1) / 2)
  return `${short.slice(0, head)}…${short.slice(short.length - (ADDRESS_MAX - 1 - head))}`
}

/** The pictures Chrome is asked for: at most this large, and at most one every `FRAME_GAP_MS`. */
const CAST = { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 800 }
const FRAME_GAP_MS = 80
/** How often a stream that says nothing else says it is still there. */
const PULSE_EVERY_S = 20
/** How often the page is asked what its cursor is where the person's pointer is. */
const CURSOR_EVERY_MS = 100
/** How long the browser stays after its session ended, unused, for the person to look at the page and click in it. */
export const AFTER_SESSION_MS = 10 * 60 * 1000

/** The commands whose answer is the page, printed: where the agent is told of errors the page logged. */
const PRINTS_THE_PAGE = new Set<HostCommand['name']>(['open', 'read', 'click', 'type', 'press'])

/** How long a command may take before the agent is told the page did not answer. */
export const COMMAND_MS = 30_000

/** `work`, or a refusal once `ms` pass; the work itself goes on. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PageError(`the page did not answer within ${ms / 1000}s: read it again, or close the browser and open it again`)), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export async function runHost(opts: HostOptions): Promise<void> {
  const token = randomBytes(16).toString('hex')
  const viewToken = randomBytes(16).toString('hex')
  let chrome: Chrome
  try {
    chrome = await launchChrome(opts.chromePath)
  } catch (err) {
    await writeState(opts.stateFile, { error: err instanceof Error ? err.message : String(err) })
    return
  }

  let page: CdpSession | undefined
  let pageId: string | undefined
  /** The page connection Chrome is drawing pictures on; none while nobody watches. */
  let casting: CdpSession | undefined
  let lastUse = Date.now()
  let screenUrl = ''
  let screenShown = false
  /** What the newest screen line said the browser showed: said again by a line that keeps it. */
  let screenLabel = ''

  /** Dialogs the page opened since the last command answered, each accepted as it opened. */
  let dialogs: string[] = []
  /** Until when the diary says the browser stays past its session's end; 0 until it says so. */
  let keptUntil = 0

  /** The console's lines, and the number of the newest one the agent was told the errors up to. */
  const log = consoleLog()
  let toldUpTo = 0
  /** Which of a page's lines are new: a page listened to again says its kept lines again. */
  const once = heardOnce()
  /** Per page, how many errors it said since it last went to an address. */
  const pageErrors = new Map<string, number>()

  /** Whoever watches the screen, and what it shows them. */
  const watchers = screenWatchers(log)
  /** A line of the console: kept, and told to whoever watches. */
  const note = (said: Said): void => {
    log.add(said)
    watchers.pourConsole()
  }
  /** When the page was last asked what its pointer looks like, and whether it is being asked. */
  let askedAt = 0
  let asking = false

  /** The last attach, so two callers never attach to a new tab at once. */
  let attaching: Promise<CdpSession> | undefined

  /** The page the agent is on, connected, with the screencast running on it. Follows a new tab. */
  const current = (): Promise<CdpSession> => {
    const run = (attaching ?? Promise.resolve(undefined)).catch(() => undefined).then(() => attach())
    attaching = run
    return run
  }
  const attach = async (): Promise<CdpSession> => {
    const target: PageTarget | undefined = activePage(await listPages(chrome.endpoint).catch(() => []))
    if (!target) throw new PageError('the browser has no page open')
    if (page?.open && target.id === pageId) return page
    const next = await connectCdp(target.webSocketDebuggerUrl!)
    next.on('Page.screencastFrame', params => {
      watchers.picture(Buffer.from(String(params['data']), 'base64'))
      // Chrome draws the next picture once this one is taken: taken a moment later, so a page
      // that moves all the time costs a bounded number of pictures, and not at all once nobody
      // watches, whatever became of the call that told Chrome to stop.
      setTimeout(() => {
        if (casting === next && watchers.size > 0) void next.send('Page.screencastFrameAck', { sessionId: params['sessionId'] }).catch(() => {})
      }, FRAME_GAP_MS)
    })
    // A dialog blocks the page until answered: every one is accepted at once, and the next
    // answer to the agent names it.
    next.on('Page.javascriptDialogOpening', params => {
      dialogs.push(`${String(params['type'])} ${JSON.stringify(String(params['message'] ?? ''))}`)
      void next.send('Page.handleJavaScriptDialog', { accept: true, ...(params['type'] === 'prompt' ? { promptText: String(params['defaultPrompt'] ?? '') } : {}) }).catch(() => {})
    })
    // The page's console, its errors counted as the page's own.
    const id = target.id
    const pageConsole = listenToConsole(
      next,
      () => once(id),
      said => {
        if (said.level === 'error') pageErrors.set(id, (pageErrors.get(id) ?? 0) + 1)
        note(said)
      },
    )
    next.on('Page.frameNavigated', params => {
      const frame = params['frame'] as { parentId?: string; url?: string } | undefined
      if (!frame || frame.parentId || typeof frame.url !== 'string') return
      pageErrors.set(id, 0)
      watchers.actedNowhere()
      note(went(frame.url))
      pageConsole.went()
    })
    await next.send('Page.enable')
    const previous = page
    page = next
    pageId = id
    previous?.close()
    // The agent is on another tab now: the console says so, with the errors that tab had
    // said already when it is one the agent comes back to, then what the tab said meanwhile.
    if (previous) note(went(target.url, Date.now(), pageErrors.get(id)))
    await pageConsole.listen()
    await cast()
    return next
  }

  /**
   * What the pointer looks like where the person moved it, told to whoever watches when it is
   * not what they were told before: the pictures Chrome draws hold no pointer, so its shape is
   * the watcher's to draw, and only the page knows it. Asked of the page a few times a second at
   * most, and never twice at once, since a pointer crossing the picture asks all the way.
   */
  const follow = async (p: CdpSession, x: number, y: number): Promise<void> => {
    if (asking || Date.now() - askedAt < CURSOR_EVERY_MS) return
    asking = true
    askedAt = Date.now()
    let said: string | undefined
    try {
      // A page may name pictures of its own before the keyword it falls back on: the keyword is
      // what a watcher is told, and anything else is the plain arrow.
      said = (await cursorAt(p, x, y)).split(',').at(-1)?.trim()
    } finally {
      asking = false
    }
    watchers.cursor(CURSORS.find(known => known === said) ?? 'default')
  }

  /**
   * What the page has selected, told to whoever watches when it changed. The picture is pixels:
   * a person copying out of it copies these words, with their own browser, so they must have them
   * before they press the keys. Read after the things that change a selection — a press that ends
   * a drag, a key, select-all — and never while the pointer is only moving.
   */
  const readSelection = async (p: CdpSession): Promise<void> => {
    watchers.selection(await selectionIn(p, MAX_SELECTION))
  }

  /** Chrome draws pictures of the page the agent is on while someone watches, and none otherwise. */
  let castTurn: Promise<void> = Promise.resolve()
  const cast = (): Promise<void> =>
    (castTurn = castTurn.then(async () => {
      const wanted = watchers.size > 0 && page?.open ? page : undefined
      if (wanted === casting) return
      const was = casting
      casting = wanted
      // A picture from before the pause is not what the page shows now.
      watchers.forgetPicture()
      if (was?.open) await was.send('Page.stopScreencast').catch(() => {})
      if (wanted) await wanted.send('Page.startScreencast', CAST).catch(() => {})
    }))

  /**
   * Tell each watcher what the address bar says, when it is not what it was last told; a watcher
   * whose stream is full is told at a later turn. A page that opened in a new tab is followed
   * first, so the address is never one page's over another's picture.
   */
  let pulseIn = PULSE_EVERY_S
  const tell = async (): Promise<void> => {
    if (watchers.size === 0) return
    // A browser on someone's screen is not unused, whether or not they click in it.
    lastUse = Date.now()
    const target = activePage(await listPages(chrome.endpoint).catch(() => []))
    if (target && target.id !== pageId) await current().catch(() => {})
    const pulse = --pulseIn <= 0
    if (pulse) pulseIn = PULSE_EVERY_S
    watchers.address({ url: (target?.url ?? '').slice(0, MAX_URL), title: (target?.title ?? '').slice(0, MAX_TITLE) }, pulse)
  }
  try {
    await current()
  } catch (err) {
    await chrome.close()
    await writeState(opts.stateFile, { error: err instanceof Error ? err.message : String(err) })
    return
  }

  const writeScreen = async (line: ScreenLine): Promise<void> => {
    if (!opts.diary) return
    await appendFile(opts.diary, JSON.stringify({ ...line, at: new Date().toISOString() }) + '\n').catch(() => {})
  }

  let ending: Promise<void> | undefined
  const end = (): Promise<void> =>
    (ending ??= (async () => {
      clearInterval(timer)
      clearInterval(telling)
      watchers.end()
      page?.close()
      const closed = new Promise<void>(resolve => server.close(() => resolve()))
      server.closeAllConnections()
      await closed
      if (screenShown) await writeScreen({ kind: 'screen', url: screenUrl, label: 'browser · closed', ended: true })
      await chrome.close()
      // A browser started after this one closed writes the same file: only this one's goes.
      const state = await readFile(opts.stateFile, 'utf8').catch(() => '')
      if (state.includes(token)) await rm(opts.stateFile, { force: true })
    })())

  /** The page the agent is on after what it did on `before`: a new tab a link opened has only begun to load, and is waited for. */
  const landed = async (before: CdpSession): Promise<CdpSession> => {
    const now = await current()
    if (now === before) return now
    await settle(now)
    // A sign-in's window closes itself once it is done: the page that opened it is the one again.
    return current()
  }

  const command = async (cmd: HostCommand): Promise<HostAnswer> => {
    // The console is what the browser kept: it is read whatever became of the page.
    if (cmd.name === 'console') {
      toldUpTo = log.newest
      return { ok: true, output: printConsole(log.lines) }
    }
    const [first = '', second = ''] = cmd.args
    const ref = (): number => {
      const n = Number(first)
      if (!Number.isInteger(n) || n < 1) throw new PageError(`${first || '(nothing)'} is not an element number: use the number in brackets from the last read`)
      return n
    }
    const p = await current()
    switch (cmd.name) {
      case 'open': {
        await navigate(p, first)
        const output = await readPage(p)
        // The chat gets a screen here, where the agent used the browser.
        const url = /^URL: (.*)$/m.exec(output)?.[1] ?? first
        screenLabel = `browser · ${shortAddress(url)}`
        await writeScreen({ kind: 'screen', url: screenUrl, label: screenLabel })
        screenShown = true
        // A browser opened again in a session that had ended keeps nothing from before it.
        keptUntil = 0
        return { ok: true, output }
      }
      case 'read':
        return { ok: true, output: await readPage(p) }
      case 'click':
        watchers.acted({ ...(await click(p, ref())), act: 'click' })
        return { ok: true, output: await readPage(await landed(p)) }
      case 'type':
        watchers.acted({ ...(await typeInto(p, ref(), second)), act: 'type' })
        return { ok: true, output: await readPage(await landed(p)) }
      case 'press':
        await press(p, first)
        return { ok: true, output: await readPage(await landed(p)) }
      case 'screenshot':
        return { ok: true, output: '', png: (await screenshot(p)).toString('base64') }
      case 'eval':
        return { ok: true, output: await runScript(p, first) }
      case 'close':
        setImmediate(() => void end())
        return { ok: true, output: 'The browser is closed.' }
    }
  }

  /** The command before, so the next one starts once it has answered. */
  let queue: Promise<unknown> = Promise.resolve()

  /** The answer to a command as it came, with what the agent would not see in it named first. */
  const answer = async (body: unknown): Promise<HostAnswer> => {
    let said: HostAnswer
    try {
      // One command at a time: two at once on one page would cancel each other's loads. The
      // next waits for this one's answer, which comes within COMMAND_MS whatever the page does.
      const turn = queue.then(() => withTimeout(command(body as HostCommand), COMMAND_MS))
      queue = turn.catch(() => {})
      said = await turn
    } catch (err) {
      said = { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
    const named = dialogs.map(d => `Dialog, accepted: ${d}`)
    dialogs = []
    // The page as printed says nothing of its console: an error it logged since the agent was
    // last told is named before the print, so the agent knows to read the console.
    const fresh = said.ok && PRINTS_THE_PAGE.has((body as HostCommand | undefined)?.name as HostCommand['name']) ? log.errorsAfter(toldUpTo) : 0
    if (fresh > 0) {
      named.push(errorsNote(fresh))
      toldUpTo = log.newest
    }
    if (!named.length) return said
    return said.ok ? { ...said, output: [...named, '', said.output].join('\n') } : { ok: false, reason: [...named, said.reason].join('\n') }
  }

  const server = createServer((req, res) => {
    void serve(req, res).catch(err => {
      if (!res.headersSent) res.writeHead(500).end(err instanceof Error ? err.message : String(err))
    })
  })

  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const said = url.searchParams.get('t') ?? req.headers['x-browser-token']
    // The screen's own two paths take the screen's token; every other path is the command's.
    const ofScreen = url.pathname === '/stream' || url.pathname === '/input'
    if (!sameToken(said, ofScreen ? viewToken : token)) return void res.writeHead(403).end()
    if (req.method === 'GET' && url.pathname === '/alive') return void res.writeHead(204).end()
    if (req.method === 'GET' && url.pathname === '/stream') {
      if (watchers.full) return void res.writeHead(503).end()
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', connection: 'close' })
      res.flushHeaders()
      const leave = watchers.join(res)
      req.on('close', () => {
        leave()
        void cast()
      })
      void cast()
      void tell().catch(() => {})
      return
    }
    if (req.method !== 'POST') return void res.writeHead(404).end()
    const body = await readBody(req)
    lastUse = Date.now()
    if (url.pathname === '/input') {
      const input = body as ScreenInput
      const p = await current()
      if (input?.type === 'back' || input?.type === 'forward') {
        await stepHistory(p, input.type === 'back' ? -1 : 1)
        return void res.writeHead(204).end()
      }
      const calls = inputCalls(input)
      for (const call of calls) await p.send(call.method, call.params).catch(() => {})
      // The page hovers under the pointer now: what it shows there is asked for and passed on,
      // without the person waiting for the answer to their move.
      if (input?.type === 'move') void follow(p, input.x, input.y).catch(() => {})
      // A press let go, a key, select-all: what the page has selected may be another thing now.
      else if (calls.length && input?.type !== 'scroll') void readSelection(p).catch(() => {})
      return void res.writeHead(calls.length ? 204 : 400).end()
    }
    if (url.pathname === '/command') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await answer(body)))
    res.writeHead(404).end()
  }

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  screenUrl = `http://127.0.0.1:${port}/?t=${viewToken}`

  const telling = setInterval(() => void tell().catch(() => {}), 1000)

  const diary = opts.diary ? await followDiary(opts.diary) : undefined
  let sessionEnded = false

  /**
   * The browser outlives its session: the diary says until when, so whoever reads it keeps showing
   * the live view until then. Said again while the browser is still being used, each time for the
   * whole window from that use, so a person reading the page keeps it as long as they are there;
   * at most one line per half a window, so a session's diary never fills with them.
   */
  const keepAfterSession = async (): Promise<void> => {
    const until = lastUse + AFTER_SESSION_MS
    if (!screenShown || until - keptUntil < AFTER_SESSION_MS / 2) return
    keptUntil = until
    await writeScreen({ kind: 'screen', url: screenUrl, label: screenLabel, until: new Date(until).toISOString() })
  }

  const timer = setInterval(() => {
    void (async () => {
      // Once the session has ended the browser is the person's alone: it goes sooner when they leave it.
      if (Date.now() - lastUse > (sessionEnded ? AFTER_SESSION_MS : opts.idleMs)) return end()
      if (!diary) return
      const lines = await diary()
      // The session's checkout is reclaimed: there is nowhere left to say what the browser shows.
      if (lines === undefined) return end()
      for (const line of lines) {
        // A session that stops on a question ends `waiting`, and its browser is for the answer: it
        // stays while the person is there, as a session still going does.
        if (line['kind'] === 'ended' && line['status'] !== 'waiting') sessionEnded = true
        // The session goes again, on an answer or on more work: anything but its own end and this
        // browser's own lines says so, and the browser is the session's again, not the person's alone.
        else if (line['kind'] !== 'screen' && line['kind'] !== 'ended') {
          sessionEnded = false
          keptUntil = 0
        }
      }
      if (sessionEnded) await keepAfterSession()
    })()
  }, 2000)

  chrome.process.once('exit', () => void end())
  process.once('SIGTERM', () => void end())
  process.once('SIGINT', () => void end())

  await writeState(opts.stateFile, { pid: process.pid, port, token } satisfies HostState)
  await new Promise<void>(resolve => server.once('close', () => resolve()))
  await ending
}

/** Whether a request carries the token asked of it, compared in a time that tells nothing of where they differ. */
function sameToken(said: string | string[] | null | undefined, token: string): boolean {
  if (typeof said !== 'string') return false
  const a = Buffer.from(said)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Follow the session's diary at `path` from where it stands now: each call answers the lines written
 * since the call before, parsed, or `undefined` once the file is gone. An `ended` line is then
 * this session ending, not an earlier one. Only whole lines are read: a line still being written is
 * read again, complete, next time. A diary written back shorter (a session resumed from its record) is
 * followed from its end.
 */
async function followDiary(path: string): Promise<() => Promise<Record<string, unknown>[] | undefined>> {
  let offset = (await stat(path).catch(() => undefined))?.size ?? 0
  return async () => {
    const read = await readFrom(path, offset)
    if (read === undefined) return undefined
    if (read.size < offset) offset = read.size
    const whole = read.bytes.lastIndexOf(0x0a) + 1
    offset += whole
    return diaryLines(read.bytes.subarray(0, whole))
  }
}

/** The file's bytes from `offset` on and its size, or `undefined` when the file is gone. */
async function readFrom(path: string, offset: number): Promise<{ bytes: Buffer; size: number } | undefined> {
  const handle = await open(path, 'r').catch(() => undefined)
  if (!handle) return undefined
  try {
    const { size } = await handle.stat()
    if (size <= offset) return { bytes: Buffer.alloc(0), size }
    const buffer = Buffer.alloc(size - offset)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    return { bytes: buffer.subarray(0, bytesRead), size }
  } finally {
    await handle.close()
  }
}

/** The diary lines in `bytes`, each parsed; a line that is not JSON is skipped. */
function diaryLines(bytes: Buffer): Record<string, unknown>[] {
  return bytes
    .toString('utf8')
    .split('\n')
    .flatMap(line => {
      try {
        return line.trim() ? [JSON.parse(line) as Record<string, unknown>] : []
      } catch {
        return []
      }
    })
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1_000_000) throw new Error('request too large')
  }
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

async function writeState(file: string, state: HostState | { error: string }): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(file, JSON.stringify(state), { mode: 0o600 })
}
