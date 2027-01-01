import '../../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { worktreePath } from '../../folder/own-folder.js'
import { sessionFolder } from '../../folder/session-folders.js'
import { agentBranchName } from '../../folder/names.js'
import { after, before, test } from 'node:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { OPENAGENT_DIR, PROJECTS } from '@openagt/plugins'
import { sessionsHome } from '@openagt/local-data'
import { localHost as openSessions } from '../../engine/host.js'
import { writeSession } from '../../record-store.js'
import type { SessionEvent } from '../../log/session-event.js'
import type { PageFeedEvent } from '../../log/stream.js'
import { pluginsWithSessions, git, removeRepo, testRepo } from '../../testing.js'
import { fakeApp, rpcHost } from '@openagt/ui/testing'
import { fakePlugins } from '@openagt/plugins/testing'
import { eventsAddress, EVENTS_ROUTE } from '../events-address.js'
import { eventsRoute } from '../events-route.js'
import { callDetail, kept, log, logBefore } from '../server.js'

// A long session's page: what it is sent to open on, the batches before that, a call's output, and
// the stream it follows. The session is a working one's files, read as the server part reads them.

const AGENT = '2026-07-19T10-00-00-000Z'
/** What every command of the session printed: nothing of it is sent until its row is opened. */
const PRINTED = 'x'.repeat(2000)

/** A turn of the session's diary: its prompt, `steps` commands with what each printed, the answer and the turn's end. 100 lines with 48 steps. */
function turn(n: number, steps = 48): unknown[] {
  const calls = Array.from({ length: steps }, (_, at) => [
    { kind: 'action', label: 'Bash', detail: `echo ${n}.${at}`, whole: `echo ${n}.${at}\n# the whole command`, id: `t${n}c${at}` },
    { kind: 'output', id: `t${n}c${at}`, text: `${n}.${at} ${PRINTED}` },
  ]).flat()
  return [{ kind: 'start', prompt: `prompt ${n}` }, ...calls, { kind: 'said', text: `answer ${n}` }, { kind: 'result', text: `answer ${n}` }, { kind: 'cost', usd: 1 }]
}

/** Ten turns: 1,000 lines, 2 MB of them what the commands printed. */
const DIARY = Array.from({ length: 10 }, (_, n) => turn(n + 1)).flat()

const PROJECT = 'shop'

let dir: string
let diary: string
let server: Server
let configHome: string | undefined

/** This computer's sessions, as the dashboard opens them. */
const sessions = openSessions({ plugins: fakePlugins() })

/** The project the calls are in. */
const host = rpcHost({ project: async () => ({ id: PROJECT, name: PROJECT, dir }), plugins: pluginsWithSessions(sessions) })

/** A session at work in `folder`: its live card and its log. */
async function working(folder: string, lines: unknown[]): Promise<string> {
  const own = join(folder, OPENAGENT_DIR)
  await mkdir(own, { recursive: true })
  await writeFile(join(own, `${AGENT}.json`), JSON.stringify(CARD))
  const file = join(own, `${AGENT}.jsonl`)
  await writeFile(file, lines.map(line => JSON.stringify(line) + '\n').join(''))
  return file
}

const CARD = { id: AGENT, startedAt: '2026-07-19T10:00:00.000Z', status: 'running' as const, caller: { pid: 0, host: 'elsewhere' } }

before(async () => {
  dir = await testRepo()
  configHome = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = join(dir, 'cfg')
  await mkdir(process.env['XDG_CONFIG_HOME'], { recursive: true })
  await git(['worktree', 'add', '-q', '-b', agentBranchName(AGENT), worktreePath(dir, AGENT)], dir)
  diary = await working(worktreePath(dir, AGENT), DIARY)
  assert.ok((await writeSession(dir, CARD, [])).ok, 'the record landed')
  const app = fakeApp({ plugins: pluginsWithSessions(sessions) })
  await app.settings.set(PROJECTS, [{ id: PROJECT, path: dir, addedAt: CARD.startedAt }])
  server = createServer((req, res) => void eventsRoute.handle(req, res, app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
})

after(async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  if (configHome === undefined) delete process.env['XDG_CONFIG_HOME']
  else process.env['XDG_CONFIG_HOME'] = configHome
  await removeRepo(dir)
})

const isPrompt = (event: SessionEvent | undefined, text: string): boolean => event?.kind === 'driver' && event.event.type === 'start' && event.event.prompt === text

test('a long session opens on its last turns, a fraction of its log, with no command\'s output in it', async () => {
  const window = await log(host, { sessionId: AGENT })
  assert.equal(window.from, 800)
  assert.equal(window.events.length, 200)
  assert.ok(isPrompt(window.events[0], 'prompt 9'))
  assert.equal(window.turns, 8)
  const sent = JSON.stringify(window)
  assert.ok(!sent.includes(PRINTED), 'nothing a command printed')
  assert.ok(sent.includes('# the whole command'), 'each command whole: the chat judges a turn by what it ran')
  assert.ok(sent.length < 60_000, `the whole log is 2 MB; the page was sent ${sent.length} bytes`)
  // What the session spent is counted over the whole of it: the turns before the window say theirs.
  assert.equal(window.earlier.filter(event => event.kind === 'usage').length, 8)
})

test('the turns before are read a batch at a time, down to the first', async () => {
  const older = await logBefore(host, { sessionId: AGENT, before: 800 })
  assert.equal(older.from, 600)
  assert.equal(older.events.length, 200)
  assert.ok(isPrompt(older.events[0], 'prompt 7'))
  assert.ok(!JSON.stringify(older).includes(PRINTED))
  const first = await logBefore(host, { sessionId: AGENT, before: 200 })
  assert.equal(first.from, 0)
  assert.ok(isPrompt(first.events[0], 'prompt 1'))
  assert.deepEqual(first.earlier, [])
  // A place that is no place in a log is given nothing.
  assert.deepEqual((await logBefore(host, { sessionId: AGENT, before: -5 })).events, [])
  assert.deepEqual((await logBefore(host, { sessionId: AGENT, before: 1.5 })).events, [])
})

test('what one command printed is read when its row is opened', async () => {
  assert.deepEqual(await callDetail(host, { sessionId: AGENT, callId: 't2c7' }), { output: `2.7 ${PRINTED}` })
  assert.deepEqual(await callDetail(host, { sessionId: AGENT, callId: 'not-a-call' }), {})
})

test("a text the session's log only names, a skill's SKILL.md, is read as it is opened, by that name", async () => {
  const text = '# Deploy\n'
  const name = `${createHash('sha256').update(text).digest('hex')}.md`
  const folder = join(process.env['XDG_CONFIG_HOME']!, 'openagent-skill-files')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, name), text)
  assert.equal(await kept(host, { sessionId: AGENT, name }), text)
  assert.equal(await kept(host, { sessionId: AGENT, name: `${'e'.repeat(64)}.md` }), null)
  assert.equal(await kept(host, { sessionId: AGENT, name: `../openagent-skill-files/${name}` }), null)
})

const at = (address: string): string => `http://127.0.0.1:${(server.address() as AddressInfo).port}${address}`

/** The frames of the session's stream until `enough` says so, then the page goes away. `then` is done once the stream has replayed what was there. */
async function stream(from: number | undefined, enough: (frames: PageFeedEvent[]) => boolean, then?: () => Promise<void>, project: { projectId?: string } = { projectId: PROJECT }): Promise<PageFeedEvent[]> {
  const page = new AbortController()
  const res = await fetch(at(eventsAddress({ ...project, sessionId: AGENT, ...(from !== undefined ? { from } : {}) })), { signal: AbortSignal.any([page.signal, AbortSignal.timeout(10_000)]) })
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const frames: PageFeedEvent[] = []
  let text = ''
  let synced = false
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const whole = text.split('\n\n')
    text = whole.pop()!
    for (const frame of whole) if (frame.startsWith('data: ')) frames.push(JSON.parse(frame.slice('data: '.length)) as PageFeedEvent)
    if (!synced && frames.some(frame => frame.kind === 'stream-sync')) {
      synced = true
      await then?.()
    }
    if (enough(frames)) break
  }
  page.abort()
  assert.ok(enough(frames), `the stream ended after ${frames.length} frames`)
  return frames
}

test('the stream replays the same end of the log, says where it starts first, and then follows the session', async () => {
  const frames = await stream(
    undefined,
    all => all.some(frame => frame.kind === 'driver' && frame.event.type === 'output' && frame.event.id === 'new'),
    async () => {
      await appendFile(diary, JSON.stringify({ kind: 'action', label: 'Bash', detail: 'echo new', whole: 'echo new\n# whole', id: 'new' }) + '\n')
      await appendFile(diary, JSON.stringify({ kind: 'output', id: 'new', text: `new ${PRINTED}` }) + '\n')
    },
  )
  const [start, ...rest] = frames
  assert.ok(start?.kind === 'stream-window', 'where the replay starts comes before its lines')
  assert.equal(start.from, 800)
  assert.equal(start.turns, 8)
  const sync = rest.findIndex(frame => frame.kind === 'stream-sync')
  const replay = rest.slice(0, sync).filter(frame => frame.kind !== 'partial')
  assert.equal(replay.length, 200, 'the last two turns, not the thousand lines')
  assert.ok(isPrompt(replay[0] as SessionEvent, 'prompt 9'))
  // What the session writes after is followed, its output held back like the others.
  const followed = rest.slice(sync + 1).filter(frame => frame.kind === 'driver')
  assert.deepEqual(followed.map(frame => (frame.kind === 'driver' ? frame.event : undefined)), [
    { type: 'action', label: 'Bash', detail: 'echo new', whole: 'echo new\n# whole', id: 'new' },
    { type: 'output', id: 'new', text: '', held: true },
  ])
  assert.ok(!JSON.stringify(frames).includes(PRINTED))
})

test('a stream opened again by a page that holds lines replays from the first of them', async () => {
  const frames = await stream(600, all => all.some(frame => frame.kind === 'stream-sync'))
  const start = frames[0]
  assert.ok(start?.kind === 'stream-window')
  assert.equal(start.from, 600)
  assert.equal(start.turns, 6)
  assert.ok(isPrompt(frames[1] as SessionEvent, 'prompt 7'))
  // The two lines the test before appended are in the log now.
  assert.equal(frames.filter(frame => frame.kind !== 'stream-window' && frame.kind !== 'stream-sync' && frame.kind !== 'partial').length, 402)
})

test('a session with no project is followed by its id alone', async () => {
  await working(sessionFolder(sessionsHome(), AGENT), [{ kind: 'start', prompt: 'read the news' }])
  const frames = await stream(undefined, all => all.some(frame => frame.kind === 'stream-sync'), undefined, {})
  assert.ok(isPrompt(frames[1] as SessionEvent, 'read the news'))
})

test('the stream of a session that is not here ends at once, as a clean close; nothing but a read is answered', async () => {
  // The page reads a clean close as "done" instead of "lost": the distinction that lets a stopped OpenAgent look different from a quiet agent (#948).
  for (const asked of [{ projectId: 'no-such-project', sessionId: AGENT }, { projectId: PROJECT, sessionId: '2020-01-01T00-00-00-000Z' }, { projectId: PROJECT, sessionId: '../../etc' }]) {
    const res = await fetch(at(eventsAddress(asked)))
    assert.equal(res.status, 200)
    assert.equal(await res.text(), '', JSON.stringify(asked))
  }
  assert.equal(await (await fetch(at(EVENTS_ROUTE))).text(), '')
  assert.equal((await fetch(at(EVENTS_ROUTE), { method: 'POST' })).status, 405)
})
