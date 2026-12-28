import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, before, test } from 'node:test'
import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { addWorktree, agentBranchName, worktreePath } from '@openagt/git-branches'
import { OPENAGENT_DIR, type RunEvent } from '@openagt/hooks'
import { writeRun } from '@openagt/sessions'
import { nodeGitRunner } from '../git.js'
import { projectId as idFor } from '../project-id.js'
import { listTestProject } from '../test-projects.js'
import { streamAgentWindow, type PageFeedEvent } from './events.js'
import { onAgent, onAgentBefore, onCallDetail, onKept } from './reads.js'
import { provideTestContext } from './test-context.js'

// A long run's page: what the daemon sends it to open on, the batches before that, a call's
// output, and the stream it follows. The run is a working one's files, as the sessions read them.

const AGENT = '2026-07-19T10-00-00-000Z'
/** What every command of the run printed: nothing of it is sent until its row is opened. */
const PRINTED = 'x'.repeat(2000)

/** A turn of the run's diary: its prompt, `steps` commands with what each printed, the answer and the turn's end. 100 lines with 48 steps. */
function turn(n: number, steps = 48): unknown[] {
  const calls = Array.from({ length: steps }, (_, at) => [
    { kind: 'action', label: 'Bash', detail: `echo ${n}.${at}`, whole: `echo ${n}.${at}\n# the whole command`, id: `t${n}c${at}` },
    { kind: 'output', id: `t${n}c${at}`, text: `${n}.${at} ${PRINTED}` },
  ]).flat()
  return [{ kind: 'start', prompt: `prompt ${n}` }, ...calls, { kind: 'said', text: `answer ${n}` }, { kind: 'result', text: `answer ${n}` }, { kind: 'cost', usd: 1 }]
}

/** Ten turns: 1,000 lines, 2 MB of them what the commands printed. */
const DIARY = Array.from({ length: 10 }, (_, n) => turn(n + 1)).flat()

let dir: string
let projectId: string
let diary: string
let home: string | undefined

before(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-long-run-')))
  const git = nodeGitRunner()
  await git(['init', '-q'], dir)
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  await writeFile(join(dir, 'index.html'), '<h1>Hello, world!</h1>\n')
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
  await addWorktree(dir, { agentId: AGENT, branch: agentBranchName(AGENT) }, git)
  const folder = join(worktreePath(dir, AGENT), OPENAGENT_DIR)
  await mkdir(folder, { recursive: true })
  const card = { id: AGENT, startedAt: '2026-07-19T10:00:00.000Z', status: 'running', caller: { pid: 0, host: 'elsewhere' } }
  await writeFile(join(folder, `${AGENT}.json`), JSON.stringify(card))
  diary = join(folder, `${AGENT}.jsonl`)
  await writeFile(diary, DIARY.map(line => JSON.stringify(line) + '\n').join(''))
  home = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
  assert.ok((await writeRun(dir, card as Parameters<typeof writeRun>[1], [])).ok, 'the record landed')
  await listTestProject(dir, new Date().toISOString())
  provideTestContext()
  projectId = idFor(dir)
})

after(async () => {
  if (home === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = home
  await rm(dir, { recursive: true, force: true })
})

const isPrompt = (event: RunEvent | undefined, text: string): boolean => event?.kind === 'driver' && event.event.type === 'start' && event.event.prompt === text

test('a long run opens on its last turns, a fraction of its log, with no command\'s output in it', async () => {
  const window = await onAgent(projectId, AGENT)
  assert.equal(window.from, 800)
  assert.equal(window.events.length, 200)
  assert.ok(isPrompt(window.events[0], 'prompt 9'))
  assert.equal(window.turns, 8)
  const sent = JSON.stringify(window)
  assert.ok(!sent.includes(PRINTED), 'nothing a command printed')
  assert.ok(sent.includes('# the whole command'), 'each command whole: the chat judges a turn by what it ran')
  assert.ok(sent.length < 60_000, `the whole log is 2 MB; the page was sent ${sent.length} bytes`)
  // What the run spent is counted over the whole of it: the turns before the window say theirs.
  assert.equal(window.earlier.filter(event => event.kind === 'usage').length, 8)
})

test('the turns before are read a batch at a time, down to the first', async () => {
  const older = await onAgentBefore(projectId, AGENT, 800)
  assert.equal(older.from, 600)
  assert.equal(older.events.length, 200)
  assert.ok(isPrompt(older.events[0], 'prompt 7'))
  assert.ok(!JSON.stringify(older).includes(PRINTED))
  const first = await onAgentBefore(projectId, AGENT, 200)
  assert.equal(first.from, 0)
  assert.ok(isPrompt(first.events[0], 'prompt 1'))
  assert.deepEqual(first.earlier, [])
  // A place that is no place in a log is given nothing.
  assert.deepEqual((await onAgentBefore(projectId, AGENT, -5)).events, [])
  assert.deepEqual((await onAgentBefore(projectId, AGENT, 1.5)).events, [])
})

test('what one command printed is read when its row is opened', async () => {
  assert.deepEqual(await onCallDetail(projectId, AGENT, 't2c7'), { output: `2.7 ${PRINTED}` })
  assert.deepEqual(await onCallDetail(projectId, AGENT, 'not-a-call'), {})
  assert.deepEqual(await onCallDetail('no-such-project', AGENT, 't2c7'), {})
})

test("a text the run's log only names, a skill's SKILL.md, is read as it is opened, by that name, for a run there is", async () => {
  const text = '# Deploy\n'
  const name = `${createHash('sha256').update(text).digest('hex')}.md`
  const kept = join(process.env.XDG_CONFIG_HOME!, 'openagent-skill-files')
  await mkdir(kept, { recursive: true })
  await writeFile(join(kept, name), text)
  assert.equal(await onKept(projectId, AGENT, name), text)
  assert.equal(await onKept(projectId, AGENT, `${'e'.repeat(64)}.md`), null)
  assert.equal(await onKept(projectId, AGENT, `../openagent-skill-files/${name}`), null)
  assert.equal(await onKept('no-such-project', AGENT, name), null)
})

/** The frames of a stream of the run until `enough` says so, then the stream is stopped. */
async function stream(from: number | undefined, enough: (frames: PageFeedEvent[]) => boolean, then?: () => Promise<void>): Promise<PageFeedEvent[]> {
  const frames: PageFeedEvent[] = []
  let synced = false
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the stream brought ${frames.length} frames and not the ones waited for`)), 10_000)
    const stopping = streamAgentWindow(
      projectId,
      AGENT,
      frame => {
        frames.push(frame)
        if (frame.kind === 'stream-sync' && !synced) {
          synced = true
          void then?.()
        }
        if (!enough(frames)) return
        clearTimeout(timer)
        void stopping.then(stop => stop?.())
        resolve()
      },
      from,
    )
  })
  return frames
}

test('the stream replays the same end of the log, says where it starts first, and then follows the run', async () => {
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
  assert.ok(isPrompt(replay[0] as RunEvent, 'prompt 9'))
  // What the run writes after is followed, its output held back like the others.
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
  assert.ok(isPrompt(frames[1] as RunEvent, 'prompt 7'))
  // The two lines the test before appended are in the log now.
  assert.equal(frames.filter(frame => frame.kind !== 'stream-window' && frame.kind !== 'stream-sync' && frame.kind !== 'partial').length, 402)
})
