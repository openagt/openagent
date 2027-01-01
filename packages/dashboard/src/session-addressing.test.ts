import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { worktreePath, agentBranchName } from '@openagt/sessions/folder'
import { test } from 'node:test'
import { join } from 'node:path'
import { mkdtemp, rm, mkdir, writeFile, readFile, realpath, stat } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { addWorktree } from '@openagt/git-branches'
import { nodeGitRunner } from '@openagt/git'
import { dataDir, dataScopeAt } from '@openagt/local-data'
import { OPENAGENT_DIR } from '@openagt/plugins'
import type { ModuleSession } from '@openagt/sessions/server'
import { INBOX_FILE, waitingPath, writeSession, type SessionMeta } from '@openagt/sessions'
import { RESUMED_FILE, calls, listProject } from './test-support.js'

// #749, #1774: what is addressed at a SESSION has to resolve the session's own checkout, not the project:
// the session's card is there, and so is the inbox its tool reads. Addressed at the project root, a
// message reaches a file nobody reads.
//
// These run against the real registry, pointed at a temp $XDG_CONFIG_HOME so the user's own
// registry is never touched.

const QUESTION = { kind: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }, { id: 'b', label: 'Right' }] }

type Done = { ok: true } | { ok: false; error: string }

/** What a press on a session's page came to, called as the page calls it: done, or why not, in the words the module's server part or the call said it. */
async function press(projectId: string, pkg: string, name: string, input: unknown): Promise<Done> {
  const called = await calls.callModule(projectId, pkg, name, input)
  if (!called.ok) return called
  const done = called.output as Done
  return done.ok ? { ok: true } : done
}

/** The answer ask's card sends to a session's question. */
const answer = (session: { projectId: string; sessionId: string }, question: string, picked: string | string[]): Promise<Done> =>
  press(session.projectId, '@openagt/ask', 'answer', { sessionId: session.sessionId, question, picked })

/** The Stop button, and a message sent from the page's box: sessions' own server part. */
const stop = (projectId: string, sessionId: string): Promise<Done> => press(projectId, '@openagt/sessions', 'stop', { sessionId })
/** The project's sessions, as a module lists them. */
async function listed(projectId: string): Promise<ModuleSession[]> {
  const called = await calls.callModule(projectId, '@openagt/sessions', 'listed', {})
  if (!called.ok) throw new Error(called.error)
  return called.output as ModuleSession[]
}

/** A session as its page reads it. */
async function readSession(projectId: string, sessionId: string): Promise<SessionMeta | null> {
  const called = await calls.callModule(projectId, '@openagt/sessions', 'session', { sessionId })
  if (!called.ok) throw new Error(called.error)
  return called.output as SessionMeta | null
}

const message = (projectId: string, text: string, sessionId?: string): Promise<Done> => press(projectId, '@openagt/sessions', 'message', { sessionId, text })

/** A project with one session in a checkout of its own, and its record unless `record` is false. Returns its ids and the two candidate inbox paths. */
async function projectWithSessionFolder(
  owner: { pid: number; host: string } = { pid: 0, host: 'elsewhere' },
  session: { status?: string; diary?: unknown[]; record?: boolean } = {},
): Promise<{
  dir: string
  projectId: string
  sessionId: string
  agentInbox: string
  rootInbox: string
  restore: () => void
}> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-addressing-')))
  const sessionId = '2026-07-19T10-00-00-000Z'
  // A real repository with a real checkout, as the sessions list it.
  const git = nodeGitRunner()
  await git(['init', '-q'], dir)
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  await writeFile(join(dir, 'index.html'), '<h1>Hello, world!</h1>\n')
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
  await addWorktree(dir, { sessionId, branch: agentBranchName(sessionId) }, git)
  const worktree = worktreePath(dir, sessionId)
  await mkdir(join(worktree, OPENAGENT_DIR), { recursive: true })
  // The session's card is what readLiveMetas discovers, and its id is what the caller addresses.
  const card = { id: sessionId, startedAt: '2026-07-19T10:00:00.000Z', status: session.status ?? 'running', caller: owner }
  await writeFile(join(worktree, OPENAGENT_DIR, `${sessionId}.json`), JSON.stringify(card))
  await writeFile(join(worktree, OPENAGENT_DIR, `${sessionId}.jsonl`), (session.diary ?? []).map(line => JSON.stringify(line) + '\n').join(''))

  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
  // Its record, as its tool keeps it, in the project's data under this config home: what a resume is refused without.
  if (session.record !== false) assert.ok((await writeSession(dir, card as Parameters<typeof writeSession>[1], [])).ok, 'the record landed')
  const id = await listProject(dir)

  return {
    dir,
    projectId: id,
    sessionId,
    agentInbox: join(worktree, OPENAGENT_DIR, INBOX_FILE),
    rootInbox: join(dir, OPENAGENT_DIR, INBOX_FILE),
    restore: () => {
      if (previous === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = previous
    },
  }
}

const entries = async (path: string): Promise<unknown[]> =>
  (await readFile(path, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as unknown)

// Stop is a signal to the process the session's card names, whoever runs the agent. The card here
// names this test process, whose handler catches it.
test('a Stop signals the pid the session\'s card names, and writes nothing', async () => {
  const ctx = await projectWithSessionFolder({ pid: process.pid, host: hostname() })
  // A signal watcher does not keep the event loop alive: a bound timer holds it open until the
  // signal lands, and fails the test rather than letting the process drain with the wait pending.
  let signalled!: () => void
  const caught = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no SIGINT within 5s')), 5000)
    signalled = () => {
      clearTimeout(timer)
      resolve()
    }
  })
  const onSignal = (): void => signalled()
  process.on('SIGINT', onSignal)
  try {
    assert.deepEqual(await stop(ctx.projectId, ctx.sessionId), { ok: true })
    await caught
    assert.deepEqual(await entries(ctx.agentInbox), [], 'a stop is not an inbox line')
    assert.deepEqual(await entries(ctx.rootInbox), [])
  } finally {
    process.off('SIGINT', onSignal)
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('a Stop leaves an agent alone that has ended, whose process is not this computer\'s, or is gone, and says why', async () => {
  const onSignal = (): void => assert.fail('signalled a session that was not this computer\'s live one')
  process.on('SIGINT', onSignal)
  try {
    const ended = await projectWithSessionFolder({ pid: process.pid, host: hostname() }, { status: 'done' })
    try {
      assert.deepEqual(await stop(ended.projectId, ended.sessionId), { ok: false, error: 'The session had already ended.' })
    } finally {
      ended.restore()
      await rm(ended.dir, { recursive: true, force: true })
    }
    const elsewhere = await projectWithSessionFolder({ pid: process.pid, host: 'another-box' })
    try {
      assert.deepEqual(await stop(elsewhere.projectId, elsewhere.sessionId), { ok: false, error: 'This session is on another-box.' })
    } finally {
      elsewhere.restore()
      await rm(elsewhere.dir, { recursive: true, force: true })
    }
    // A dead pid on this host: nothing to signal, and nothing thrown.
    const dead = await projectWithSessionFolder({ pid: 2 ** 22 - 1, host: hostname() })
    try {
      assert.deepEqual(await stop(dead.projectId, dead.sessionId), { ok: false, error: "The session's process had already ended." })
    } finally {
      dead.restore()
      await rm(dead.dir, { recursive: true, force: true })
    }
    await new Promise(r => setTimeout(r, 50))
  } finally {
    process.off('SIGINT', onSignal)
  }
})

test('a message and an answer to a working session are lines in the inbox of the session\'s own checkout (#749/#1774)', async () => {
  // The card names this test process, so the session reads as working; its diary holds the question.
  const ctx = await projectWithSessionFolder({ pid: process.pid, host: hostname() }, { diary: [QUESTION] })
  try {
    assert.deepEqual(await message(ctx.projectId, '  also add tests ', ctx.sessionId), { ok: true })
    assert.deepEqual(await answer(ctx, 'question', 'b'), { ok: true })
    assert.deepEqual(await entries(ctx.agentInbox), [
      { kind: 'message', text: 'also add tests' },
      { kind: 'answer', question: 'Which way?', answer: 'Right' },
    ])
    assert.deepEqual(await entries(ctx.rootInbox), [])
    assert.equal(await readFile(join(ctx.dir, RESUMED_FILE), 'utf8').catch(() => ''), '', 'a working session is not resumed')
    assert.deepEqual(await message(ctx.projectId, '   ', ctx.sessionId), { ok: true }, 'an empty message is dropped')
    assert.equal((await entries(ctx.agentInbox)).length, 2)
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test("a message and an answer to an ended session resume it; a session this project has no record of is refused in words", async () => {
  const waiting = await projectWithSessionFolder({ pid: 2 ** 22 - 1, host: hostname() }, { status: 'waiting', diary: [QUESTION, { kind: 'ended', status: 'waiting' }] })
  try {
    assert.deepEqual(await answer(waiting, 'question', 'a'), { ok: true })
    assert.deepEqual(await message(waiting.projectId, 'go on', waiting.sessionId), { ok: true })
    // Each waits, in the order it came, for the one resume that sends them all.
    assert.equal(await readFile(join(waiting.dir, RESUMED_FILE), 'utf8'), `${waiting.sessionId}|||inbox\n${waiting.sessionId}|||inbox\n`)
    assert.deepEqual((await entries(waitingPath(waiting.dir, waiting.sessionId))).map(line => (line as { answer?: string; text?: string }).answer ?? (line as { text?: string }).text), ['Left', 'go on'])
    assert.deepEqual(await entries(waiting.agentInbox), [], 'nothing waits in an inbox nobody reads')
  } finally {
    waiting.restore()
    await rm(waiting.dir, { recursive: true, force: true })
  }
  const noRecord = await projectWithSessionFolder({ pid: 2 ** 22 - 1, host: hostname() }, { status: 'done', record: false })
  try {
    assert.deepEqual(await message(noRecord.projectId, 'go on', noRecord.sessionId), { ok: false, error: `no session ${noRecord.sessionId} in this project` })
  } finally {
    noRecord.restore()
    await rm(noRecord.dir, { recursive: true, force: true })
  }
})

test('a question takes one answer: a second, pressed at once in another tab, is refused with the one taken', async () => {
  const asked = { ...QUESTION, at: '2026-07-19T10:01:00.000Z' }
  const ctx = await projectWithSessionFolder({ pid: process.pid, host: hostname() }, { diary: [asked] })
  try {
    // Whichever reaches the session first is taken.
    const [left, right] = await Promise.all([answer(ctx, asked.at, 'a'), answer(ctx, asked.at, 'b')])
    const taken = left.ok ? 'Left' : 'Right'
    assert.deepEqual([left, right].filter(one => one.ok), [{ ok: true }])
    assert.deepEqual([left, right].find(one => !one.ok), { ok: false, error: `Already answered: ${taken}` })
    assert.deepEqual(await answer(ctx, asked.at, 'b'), { ok: false, error: `Already answered: ${taken}` })
    assert.deepEqual(await entries(ctx.agentInbox), [{ kind: 'answer', question: 'Which way?', answer: taken }])
    // The session went on and asked again: the new question is its own, and takes its answer.
    const again = { ...QUESTION, title: 'Which colour?', at: '2026-07-19T10:05:00.000Z' }
    await writeFile(join(worktreePath(ctx.dir, ctx.sessionId), OPENAGENT_DIR, `${ctx.sessionId}.jsonl`), [asked, { kind: 'said', text: 'Going left.' }, again].map(line => JSON.stringify(line) + '\n').join(''))
    assert.deepEqual(await answer(ctx, asked.at, 'b'), { ok: false, error: 'This question is no longer open.' })
    assert.deepEqual(await answer(ctx, again.at, 'b'), { ok: true })
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('an answer must be to the question the session\'s diary holds open, by its own options (#1774)', async () => {
  const ctx = await projectWithSessionFolder({ pid: process.pid, host: hostname() }, { diary: [QUESTION, { kind: 'said', text: 'going on' }] })
  try {
    // The agent went on after the question: it is no longer open.
    assert.deepEqual(await answer(ctx, 'question', 'a'), { ok: false, error: 'This question is no longer open.' })
    await writeFile(join(worktreePath(ctx.dir, ctx.sessionId), OPENAGENT_DIR, `${ctx.sessionId}.jsonl`), JSON.stringify(QUESTION) + '\n')
    assert.deepEqual(await answer(ctx, 'question', 'zzz'), { ok: false, error: 'every pick must be one of the question\'s options' })
    assert.deepEqual(await answer(ctx, 'question', ['a', 'b']), { ok: false, error: 'pick exactly one option' })
    assert.deepEqual(await entries(ctx.agentInbox), [])
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('a message with no session, or an unsafe session id, is refused (#749)', async () => {
  const ctx = await projectWithSessionFolder()
  try {
    assert.deepEqual(await message(ctx.projectId, 'one'), { ok: false, error: 'unknown session' })
    assert.deepEqual(await message(ctx.projectId, 'two', '../escape'), { ok: false, error: 'unknown session' })
    assert.deepEqual(await message('no-such-project', 'three', ctx.sessionId), { ok: false, error: 'unknown project' })
    assert.deepEqual(await entries(ctx.rootInbox), [])
    assert.deepEqual(await entries(ctx.agentInbox), [], 'the session is left alone')
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

// #768: a resumed session has a record from its first leg AND is going again in its checkout. The
// dedup used to keep the record and drop the live copy, so the dashboard showed a running agent as
// finished.
test('a resumed session reads as running, not as its recorded first leg (#768)', async () => {
  const ctx = await projectWithSessionFolder() // its checkout's card says `running`
  try {
    // Its first leg was recorded when it ended.
    const recorded = join(await dataDir(await dataScopeAt(ctx.dir)), 'agents', 'someone@example.com')
    await mkdir(recorded, { recursive: true })
    await writeFile(join(recorded, `${ctx.sessionId}.json`), JSON.stringify({ id: ctx.sessionId, startedAt: '2026-07-19T10:00:00.000Z', status: 'waiting' }))
    const sessions = await listed(ctx.projectId)
    const mine = sessions.filter(session => session.id === ctx.sessionId)
    assert.equal(mine.length, 1, 'still one row, not two')
    assert.equal(mine[0]?.status, 'running', 'and it reads as live, not as the recorded first leg')
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('the session a page opens is read whole, by its id: its prompt and its options; none for an id that is not there', async () => {
  const ctx = await projectWithSessionFolder({ pid: 0, host: 'elsewhere' }, { status: 'done' })
  try {
    const recorded = join(await dataDir(await dataScopeAt(ctx.dir)), 'agents', 'someone@example.com')
    await mkdir(recorded, { recursive: true })
    const id = '2026-07-18T10-00-00-000Z'
    const prompt = 'Make the list smaller. '.repeat(40)
    const options = { 'git-branches': { base: 'dev' } }
    await writeFile(join(recorded, `${id}.json`), JSON.stringify({ id, startedAt: '2026-07-18T10:00:00.000Z', status: 'done', intent: prompt, caller: { options } }))
    const session = await readSession(ctx.projectId, id)
    assert.equal(session?.intent, prompt)
    assert.equal(session?.base, 'dev')
    assert.deepEqual(session?.options, options)
    assert.equal(await readSession(ctx.projectId, '2026-07-18T10-00-00-001Z'), null)
    assert.equal(await readSession(ctx.projectId, '../card'), null)
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('a session another computer started is not continued from here: a message and an answer are refused with where it runs, and nothing is resumed', async () => {
  const ctx = await projectWithSessionFolder({ pid: 0, host: 'ubuntu-s-1vcpu-2gb-fra1' }, { status: 'waiting', diary: [QUESTION, { kind: 'ended', status: 'waiting' }] })
  try {
    const refused = { ok: false, error: 'This session is on ubuntu-s-1vcpu-2gb-fra1. Continue it there.' }
    assert.deepEqual(await message(ctx.projectId, 'go on', ctx.sessionId), refused)
    assert.deepEqual(await answer(ctx, 'question', 'a'), refused)
    await assert.rejects(stat(join(ctx.dir, RESUMED_FILE)), { code: 'ENOENT' })
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test("work a session left uncommitted is what waits on the person, as the module that keeps its checkout says it", async () => {
  const ctx = await projectWithSessionFolder({ pid: 0, host: hostname() }, { status: 'done' })
  try {
    // Ended, its branch recorded on its card, a file it never committed left in its checkout.
    const card = join(worktreePath(ctx.dir, ctx.sessionId), OPENAGENT_DIR, `${ctx.sessionId}.json`)
    await writeFile(card, JSON.stringify({ ...JSON.parse(await readFile(card, 'utf8')), branch: agentBranchName(ctx.sessionId) }))
    await writeFile(join(worktreePath(ctx.dir, ctx.sessionId), 'draft.md'), 'not committed\n')
    const items = (await calls.onWaiting()).items.filter(item => item.session === ctx.sessionId)
    assert.deepEqual(items.map(item => [item.module, item.id, item.words]), [['git-branches', `uncommitted:${ctx.sessionId}`, 'Needs commit']])
  } finally {
    ctx.restore()
    await rm(ctx.dir, { recursive: true, force: true })
  }
})
