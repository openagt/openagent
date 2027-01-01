import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { worktreePath } from '@openagt/sessions/folder'
import { withCheckouts } from './support.js'
import { test } from 'node:test'
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findSession, type SessionCard, restartedPrompt, hideLiveDir, liveDir, readLiveCard, markerCard, writeMarker, acquireSessionLock, sessionStderrPath, waitingPath, PAUSED_DETAIL, EMPTY_KEPT_MS, sweep, git, readUntimedDiary, removeRepo, testRepo } from '@openagt/sessions/testing/session'
import { appendInbox, logCardFile, logDiaryFile, takeInbox } from '@openagt/agent-driver'
import { createCheckout } from '../checkout.js'

// The sweep on real checkouts: the live card and diary as agent-driver's log leaves them, and the
// markers on the branch. The agent is never run.

/** A session's lock as its process leaves it while it lives. */
function hold(repo: string, id: string, pid: number): Promise<void> {
  return acquireSessionLock(repo, id, { pid, isAlive: () => true })
}

const NOW = new Date('2026-09-16T14:30:00.000Z')

/** Long enough after NOW that a session that committed nothing and ended by then has had no message for the time its checkout is kept. */
const KEPT_OUT = new Date(NOW.getTime() + EMPTY_KEPT_MS)

/** A checkout with a live card and diary, as a session leaves them while it works. */
async function liveSession(repo: string, id: string, host: string, pid: number, status: SessionCard['status'] = 'running', base?: string): Promise<SessionCard> {
  const checkout = await createCheckout(repo, { sessionId: id, ...(base !== undefined ? { base } : {}) })
  const started = base !== undefined ? { base, baseCommit: (await git(['rev-parse', 'HEAD'], checkout.path)).trim() } : {}
  const mark = { host, pid, ...started }
  const card: SessionCard = { id, startedAt: '2026-09-16T14:01:00.000Z', status, intent: '/work-queue', driver: 'fake', model: 'opus', branch: checkout.branch, caller: { runner: mark, pid, host, kind: 'prompt' } }
  if (status !== 'running') card.endedAt = '2026-09-16T14:20:00.000Z'
  const dir = liveDir(checkout.path)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, logCardFile(id)), JSON.stringify(card, null, 2) + '\n')
  const lines = [
    { kind: 'start', prompt: '/work-queue', at: card.startedAt },
    { kind: 'said', text: 'working…', at: '2026-09-16T14:02:00.000Z' },
    ...(status !== 'running' ? [{ kind: 'ended', status, at: card.endedAt }] : []),
  ]
  await writeFile(join(dir, logDiaryFile(id)), lines.map(l => JSON.stringify(l) + '\n').join(''))
  await git(['config', 'core.excludesFile', '/dev/null'], checkout.path).catch(() => {})
  await hideLiveDir(checkout.path)
  await writeMarker(repo, markerCard({ id, startedAt: card.startedAt, prompt: '/work-queue', driver: 'fake', model: 'opus', mark }))
  return card
}

test('a running checkout under a dead pid on this computer is ended, recorded failed with what it said, and kept for its next message, then reclaimed', async () => {
  const repo = await testRepo()
  try {
    await liveSession(repo, 'dead', 'this-box', 999_999)
    await liveSession(repo, 'alive', 'this-box', 1)
    await hold(repo, 'alive', 1)
    await liveSession(repo, 'elsewhere', 'other-box', 999_999)
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: pid => pid === 1, now: () => NOW })
    assert.deepEqual(result.recorded, [{ id: 'dead', status: 'failed' }])
    assert.deepEqual(result.kept, [{ id: 'dead', reason: 'next-message' }], 'it committed nothing: a message goes on in its checkout')
    assert.deepEqual((await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: pid => pid === 1, now: () => new Date(KEPT_OUT.getTime() + 60_000) })).reclaimed, ['dead'])
    assert.equal(await stat(worktreePath(repo, 'dead')).then(() => true, () => false), false)
    const card = await findSession(repo, 'dead')
    assert.equal(card?.status, 'failed')
    assert.equal(card?.endedAt, NOW.toISOString())
    const diary = await readUntimedDiary(repo, 'dead')
    assert.deepEqual(diary.find(l => l.kind === 'said'), { kind: 'said', text: 'working…' })
    assert.deepEqual(diary.at(-1), { kind: 'ended', status: 'failed', detail: "the session's process ended unexpectedly" })
    assert.equal((await readLiveCard(worktreePath(repo, 'alive'), 'alive'))?.status, 'running')
    assert.equal((await readLiveCard(worktreePath(repo, 'elsewhere'), 'elsewhere'))?.status, 'running')
    assert.equal((await findSession(repo, 'elsewhere'))?.status, 'running')
  } finally {
    await removeRepo(repo)
  }
})

test('a session at work when the computer went down goes on by itself once it is up, as after a restart: paused, told what was cut off, resumed once; one whose process died after the boot failed, its died line read after the NUL bytes the computer left', async () => {
  // 2026-12-08: a hard reset at 14:32 UTC. Three sessions at work then: one was recorded failed and stayed
  // so until a person wrote to it; the two that had written in the reset's last seconds were recorded
  // failed with no line saying so: the line came after the NUL bytes those writes left, and never read.
  const repo = await testRepo()
  try {
    const booted = new Date('2026-09-16T14:20:00.000Z')
    for (const id of ['down', 'after']) await liveSession(repo, id, 'this-box', 999_999)
    // The session that died on its own began its leg after the boot.
    const card = join(liveDir(worktreePath(repo, 'after')), logCardFile('after'))
    await writeFile(card, JSON.stringify({ ...JSON.parse(await readFile(card, 'utf8')), turnStartedAt: '2026-09-16T14:25:00.000Z' }))
    const working = [
      { kind: 'action', label: 'Bash', detail: 'pnpm test:changed', id: 'call-1', at: '2026-09-16T14:03:00.000Z' },
      { kind: 'action', label: 'Bash', detail: 'git status', id: 'call-2', at: '2026-09-16T14:03:01.000Z' },
      { kind: 'output', id: 'call-2', text: '', at: '2026-09-16T14:03:02.000Z' },
      { kind: 'queued', text: 'The docs too.', id: 'q1', at: '2026-09-16T14:03:02.500Z' },
      { kind: 'queued', text: 'Never mind.', id: 'q2', at: '2026-09-16T14:03:02.600Z' },
      { kind: 'unqueued', id: 'q2', at: '2026-09-16T14:03:02.700Z' },
      { kind: 'background', tasks: [{ id: 'b1', since: '2026-09-16T14:03:03.000Z', description: 'the dev server', command: 'pnpm dev' }], at: '2026-09-16T14:03:03.000Z' },
    ]
    for (const id of ['down', 'after']) await appendFile(join(liveDir(worktreePath(repo, id)), logDiaryFile(id)), working.map(l => JSON.stringify(l) + '\n').join('') + '\0'.repeat(339))
    const asked: unknown[] = []
    // Sent since its process died: its record said it worked, so nothing took it.
    await appendInbox(waitingPath(repo, 'after'), { kind: 'message', text: 'go on' })
    const deps = { plugins: withCheckouts(), host: 'this-box', isAlive: () => false, now: () => NOW, bootedAt: booted, resume: async (dir: string, session: { id: string; inbox?: true }) => (asked.push([dir, session]), { id: session.id }) }
    const result = await sweep(repo, deps)
    assert.deepEqual(result.recorded.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'after', status: 'failed' }, { id: 'down', status: 'paused' }])
    assert.deepEqual((await readUntimedDiary(repo, 'after')).at(-1), { kind: 'ended', status: 'failed', detail: "the session's process ended unexpectedly" })
    assert.deepEqual((await readUntimedDiary(repo, 'down')).at(-1), { kind: 'ended', status: 'paused', detail: PAUSED_DETAIL, by: { openagent: 'restart' } })
    assert.deepEqual(await takeInbox(waitingPath(repo, 'down')), [{ kind: 'message', text: restartedPrompt(['pnpm test:changed', 'pnpm dev']), by: { openagent: 'restart' } }, { kind: 'message', text: 'The docs too.', id: 'q1', later: true }], 'the restart line first, with what the computer cut off, then what was queued')
    assert.deepEqual(asked.sort(), [[repo, { id: 'after', inbox: true }], [repo, { id: 'down', inbox: true }]], 'the one a message waits for goes on with it')
    assert.ok(result.kept.some(k => k.id === 'down' && k.reason === 'paused'), 'its checkout is where it goes on')
    // The next tick finds it as it left it: not resumed again.
    await sweep(repo, deps)
    assert.equal(asked.length, 2)
  } finally {
    await removeRepo(repo)
  }
})

test('a session that ended but whose process died before the record: recorded as it ended, reclaimed once it had no message for a while; a waiting session is recorded and kept', async () => {
  const repo = await testRepo()
  try {
    await liveSession(repo, 'ended', 'this-box', 999_999, 'done')
    await liveSession(repo, 'asked', 'this-box', 999_999, 'waiting')
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: () => false, now: () => KEPT_OUT })
    assert.deepEqual(result.recorded.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'asked', status: 'waiting' }, { id: 'ended', status: 'done' }])
    assert.equal((await findSession(repo, 'ended'))?.status, 'done')
    assert.deepEqual(result.reclaimed, ['ended'])
    assert.equal((await findSession(repo, 'ended'))?.branch, undefined, 'its branch held nothing and went with the checkout: the record names none')
    assert.equal((await findSession(repo, 'asked'))?.branch, 'agent-asked', 'a kept checkout keeps its branch on the record')
    assert.deepEqual(result.kept, [{ id: 'asked', reason: 'waiting' }])
    assert.equal((await findSession(repo, 'asked'))?.status, 'waiting')
    assert.equal(await stat(worktreePath(repo, 'asked')).then(() => true, () => false), true, 'the answer resumes the session there')
    // The next tick finds the waiting session as it left it: kept, and its record, which says so already, is not written again.
    const again = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: () => false, now: () => KEPT_OUT })
    assert.deepEqual(again.recorded, [])
    assert.deepEqual(again.kept, [{ id: 'asked', reason: 'waiting' }])
  } finally {
    await removeRepo(repo)
  }
})

test("a session started from another session's branch that committed nothing: its branch goes with the checkout, measured from the commit on its mark", async () => {
  const repo = await testRepo()
  try {
    await git(['checkout', '-q', '-b', 'agent-plan'], repo)
    await writeFile(join(repo, 'plan.txt'), 'the plan\n')
    await git(['add', '-A'], repo)
    await git(['commit', '-q', '-m', 'Plan'], repo)
    await git(['push', '-q', 'origin', 'agent-plan'], repo)
    await git(['checkout', '-q', 'main'], repo)
    await liveSession(repo, 'sub', 'this-box', 999_999, 'done', 'agent-plan')
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: () => false, now: () => KEPT_OUT })
    assert.deepEqual(result.reclaimed, ['sub'])
    assert.equal((await findSession(repo, 'sub'))?.branch, undefined, 'the record names no branch')
    assert.equal((await git(['ls-remote', '--heads', 'origin', 'agent-sub'], repo)).trim(), '', 'and nothing was pushed')
  } finally {
    await removeRepo(repo)
  }
})

test('a marker of this computer with no checkout behind it: failed with the stderr the spawn left, else stopped as gone', async () => {
  const repo = await testRepo()
  try {
    const mark = { host: 'this-box', pid: 999_999 }
    await writeMarker(repo, markerCard({ id: 'crashed', startedAt: '2026-09-16T14:01:00.000Z', prompt: '/work-queue', driver: 'fake', model: 'opus', mark }))
    await mkdir(join(repo, '.agent-runner', 'runs'), { recursive: true })
    await writeFile(sessionStderrPath(repo, 'crashed'), 'node: cannot find module agent-driver\n')
    await writeMarker(repo, markerCard({ id: 'vanished', startedAt: '2026-09-16T14:02:00.000Z', prompt: '/work-queue', driver: 'fake', model: 'opus', mark }))
    await writeMarker(repo, markerCard({ id: 'theirs', startedAt: '2026-09-16T14:03:00.000Z', prompt: '/work-queue', driver: 'fake', model: 'opus', mark: { ...mark, host: 'other-box' } }))
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: () => false, now: () => NOW })
    assert.deepEqual(result.recorded.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'crashed', status: 'failed' }, { id: 'vanished', status: 'stopped' }])
    assert.match((await readUntimedDiary(repo, 'crashed'))[0]!['detail'] as string, /cannot find module agent-driver/)
    assert.equal((await findSession(repo, 'theirs'))?.status, 'running', "another computer's marker is that computer's")
  } finally {
    await removeRepo(repo)
  }
})

test('a marker whose lock a live process holds and whose checkout is not there yet is a session still booting: left alone', async () => {
  const repo = await testRepo()
  try {
    // A detached session's marker carries no pid: the lock, taken before the marker, is what says it lives.
    const mark = { host: 'this-box' }
    await writeMarker(repo, markerCard({ id: 'booting', startedAt: '2026-09-16T14:01:00.000Z', prompt: '/work-queue', driver: 'fake', model: 'opus', mark }))
    await hold(repo, 'booting', 1)
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: pid => pid === 1, now: () => NOW })
    assert.deepEqual(result.recorded, [])
    assert.equal((await findSession(repo, 'booting'))?.status, 'running')
    assert.equal((await git(['status', '--porcelain'], repo)).trim(), '')
  } finally {
    await removeRepo(repo)
  }
})

test('a session being resumed holds its lock: its kept checkout still saying waiting is not recorded over the running record', async () => {
  const repo = await testRepo()
  try {
    // The resume has written the record running and holds the lock; its session has not reopened the live card yet.
    await liveSession(repo, 'resuming', 'this-box', 999_999, 'waiting')
    await hold(repo, 'resuming', 1)
    const mark = { host: 'this-box', pid: 1 }
    await writeMarker(repo, markerCard({ id: 'resuming', startedAt: '2026-09-16T14:01:00.000Z', prompt: '/work-queue', driver: 'fake', model: 'opus', mark }))
    const result = await sweep(repo, { plugins: withCheckouts(), host: 'this-box', isAlive: pid => pid === 1, now: () => NOW })
    assert.deepEqual(result, { recorded: [], reclaimed: [], kept: [] })
    assert.equal((await findSession(repo, 'resuming'))?.status, 'running')
  } finally {
    await removeRepo(repo)
  }
})


test('an ended session that committed nothing keeps its checkout, with the files git ignores, for its next message: until it has had none for a week', async () => {
  const repo = await testRepo()
  try {
    await liveSession(repo, 'quiet', 'this-box', 999_999, 'done')
    const checkout = worktreePath(repo, 'quiet')
    // What it installed, which git ignores.
    await mkdir(join(checkout, 'node_modules'))
    await writeFile(join(checkout, 'node_modules', '.gitignore'), '*\n')
    await writeFile(join(checkout, 'node_modules', 'dep.js'), '')
    const ended = Date.parse('2026-09-16T14:20:00.000Z')
    const deps = { plugins: withCheckouts(), host: 'this-box', isAlive: () => false }
    const lately = await sweep(repo, { ...deps, now: () => new Date(ended + EMPTY_KEPT_MS - 60_000) })
    assert.deepEqual(lately.kept, [{ id: 'quiet', reason: 'next-message' }])
    assert.equal((await stat(join(checkout, 'node_modules', 'dep.js'))).isFile(), true)
    assert.equal((await findSession(repo, 'quiet'))?.branch, 'agent-quiet', 'its branch stays on the record')
    const after = await sweep(repo, { ...deps, now: () => new Date(ended + EMPTY_KEPT_MS) })
    assert.deepEqual(after.reclaimed, ['quiet'])
    assert.equal(await stat(checkout).then(() => true, () => false), false)
    assert.equal((await findSession(repo, 'quiet'))?.branch, undefined, 'and its empty branch went with it')
  } finally {
    await removeRepo(repo)
  }
})

test('an ended session whose branch holds work not merged keeps its checkout, until its pull request merged at that commit (#2416)', async () => {
  const repo = await testRepo()
  try {
    const card = await liveSession(repo, 'worked', 'this-box', 999_999, 'done')
    const checkout = worktreePath(repo, 'worked')
    await writeFile(join(checkout, 'work.txt'), 'work\n')
    await git(['add', 'work.txt'], checkout)
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'work'], checkout)
    const tip = (await git(['rev-parse', 'HEAD'], checkout)).trim()
    await writeFile(join(liveDir(checkout), logCardFile('worked')), JSON.stringify({ ...card, pr: { number: 7, url: 'https://git.example/pull/7' } }, null, 2) + '\n')
    const asked: unknown[][] = []
    let merged = false
    // The git host names the last commit it merged: the branch's, once it is.
    const mergeCommit = async (...args: unknown[]) => (asked.push(args), merged ? { pending: false as const, commit: 'c0ffee', head: tip } : { pending: false as const })
    const deps = { plugins: withCheckouts({ git: { accounts: { mergeCommit } } }), host: 'this-box', isAlive: () => false }
    const first = await sweep(repo, { ...deps, now: () => NOW })
    assert.deepEqual(first.kept, [{ id: 'worked', reason: 'holds-work' }])
    assert.deepEqual(asked, [[repo, card.branch, 7]])
    assert.equal((await stat(checkout)).isDirectory(), true)
    // A minute later the git host is left alone; five minutes later it is asked again, and the request merged.
    merged = true
    const soon = await sweep(repo, { ...deps, now: () => new Date(NOW.getTime() + 60_000) })
    assert.deepEqual(soon.kept, [{ id: 'worked', reason: 'holds-work' }])
    assert.equal(asked.length, 1)
    const later = await sweep(repo, { ...deps, now: () => new Date(NOW.getTime() + 6 * 60_000) })
    assert.deepEqual(later.reclaimed, ['worked'])
    assert.equal(await stat(checkout).then(() => true, () => false), false)
  } finally {
    await removeRepo(repo)
  }
})
