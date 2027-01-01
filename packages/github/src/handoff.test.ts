import '../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { GitRunner } from '@openagt/git'
import type { SessionSummary } from '@openagt/sessions'
import { sessionSummary } from '@openagt/sessions/testing'
import type { Handoff } from '@openagt/git-branches'
import { prHandoffOf, readEarlierPr, readSessionPr, requestText, type PrRead } from './handoff.js'
import { holdRequest, type GitHostFor, type GitHostRequest, type LinkedPr } from './pulls.js'
import { HELD_MS } from './pulls.js'

// The pull request of an ended session's work (#799), in the bar above its message box: which of its
// branch's requests is the session's, what the bar offers for it, and what a new one says. The
// branch's facts are given as git-branches would read them; the requests as GitHub would answer.

const HANDOFF: Handoff = {
  branch: 'agent/fix',
  exists: true,
  commits: [{ sha: 'c2'.padEnd(40, '0'), subject: 'Second' }, { sha: 'c1'.padEnd(40, '0'), subject: 'First' }] as Handoff['commits'],
  files: [{ path: 'a.ts', insertions: 3, deletions: 1 }] as Handoff['files'],
  insertions: 3,
  deletions: 1,
  empty: false,
  hasRemote: true,
  pushed: true,
  merged: false,
}
const OPEN: LinkedPr = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', title: 'Fix', headRefOid: HANDOFF.commits[0]!.sha }
const read = (over: Partial<PrRead> = {}, handoff: Partial<Handoff> = {}): PrRead => ({ at: { cwd: '/repo', branch: 'agent/fix', changedNothing: false }, handoff: { ...HANDOFF, ...handoff }, movedPast: false, onGithub: true, ...over })
const noCarries = async () => undefined

test('a branch with work no request has, on GitHub and committed, is offered a request; pushed or not is said', async () => {
  assert.deepEqual(await prHandoffOf(read(), noCarries), { open: { pushed: true, branch: 'agent/fix' } })
  assert.deepEqual(await prHandoffOf(read({}, { pushed: false }), noCarries), { open: { pushed: false, branch: 'agent/fix' } })
  // What a request into the default branch carries beyond the session's own work goes with the offer.
  const carries = { base: 'origin/feature', commits: 4, files: 6, insertions: 40, deletions: 2 }
  assert.deepEqual(await prHandoffOf(read(), async () => carries), { open: { pushed: true, branch: 'agent/fix', carries } })
})

test('no request is offered for work left uncommitted, a landed session, a gone, empty or merged branch, no remote, or a repository not on GitHub', async () => {
  for (const [over, handoff] of [
    [{}, { pendingFiles: ['a.ts'] }],
    [{}, { landed: true }],
    [{}, { exists: false }],
    [{}, { empty: true }],
    [{}, { merged: true }],
    [{}, { hasRemote: false }],
    [{ onGithub: false }, {}],
  ] as [Partial<PrRead>, Partial<Handoff>][]) {
    assert.deepEqual(await prHandoffOf(read(over, handoff), noCarries), {}, JSON.stringify([over, handoff]))
  }
  assert.deepEqual(await prHandoffOf(undefined), {})
})

test("the session's open request: its merge is offered; armed, it merges by itself; commits it does not have yet are pushed first", async () => {
  assert.deepEqual(await prHandoffOf(read({ pr: OPEN }), noCarries), { pr: OPEN, merge: true })
  assert.deepEqual(await prHandoffOf(read({ pr: { ...OPEN, armed: true } }), noCarries), { pr: { ...OPEN, armed: true }, armed: true })
  // The request's head is an earlier commit of the branch: the newer one is pushed into it.
  const behind = { ...OPEN, headRefOid: HANDOFF.commits[1]!.sha }
  assert.deepEqual(await prHandoffOf(read({ pr: behind }, { pushed: false }), noCarries), { pr: behind, update: true })
  // A branch that differs from origin because the request was updated on GitHub has nothing to push.
  const elsewhere = { ...OPEN, headRefOid: 'f'.repeat(40) }
  assert.deepEqual(await prHandoffOf(read({ pr: elsewhere }, { pushed: false }), noCarries), { pr: elsewhere, merge: true })
})

test('a merged or closed request is named and nothing offered; work committed past it is offered the next one', async () => {
  const merged = { ...OPEN, state: 'MERGED' }
  assert.deepEqual(await prHandoffOf(read({ pr: merged }), noCarries), { pr: merged })
  assert.deepEqual(await prHandoffOf(read({ pr: merged, movedPast: true }), noCarries), { pr: merged, open: { pushed: true, branch: 'agent/fix' } })
})

/** A git host answering the branch's requests as told, counting its reads. */
function hostAnswering(requests: GitHostRequest[]): { gitHost: GitHostFor; reads: () => number } {
  let reads = 0
  return { gitHost: async () => ({ requests: async () => (reads++, { ok: true, requests }) }), reads: () => reads }
}
const REQUEST: GitHostRequest = { number: 7, url: OPEN.url, state: 'open', title: 'Fix', draft: false, branch: 'agent/fix', head: OPEN.headRefOid!, createdAt: '2026-08-21T10:00:00Z' }
const session = (said: Partial<SessionSummary>): SessionSummary => sessionSummary({ branch: 'agent/fix', ...said })
const deps = (gitHost: GitHostFor) => ({ gitHost, branch: async () => HANDOFF, onGithub: async () => true, git: (async () => '') as GitRunner })

test("the session's request is the one its record names, read live for its state; one GitHub no longer lists keeps its number", async () => {
  const { gitHost } = hostAnswering([{ ...REQUEST, state: 'merged' }])
  const found = await readSessionPr('/repo-recorded', 'r1', session({ pr: { number: 7, url: OPEN.url } }), undefined, deps(gitHost))
  assert.equal(found?.pr?.state, 'MERGED')
  const gone = await readSessionPr('/repo-unlisted', 'r1', session({ pr: { number: 9, url: 'https://github.com/o/r/pull/9' } }), undefined, deps(hostAnswering([]).gitHost))
  assert.deepEqual(gone?.pr, { number: 9, url: 'https://github.com/o/r/pull/9', state: 'UNKNOWN', title: '' })
})

test("a recorded request of another branch's name, a contributor's the session was called on and pushed to, is read among the project's requests for its state (#2982)", async () => {
  const theirs: GitHostRequest = { ...REQUEST, number: 3893, url: 'https://github.com/o/r/pull/3893', branch: 'fix/stream-end-error', state: 'merged' }
  const gitHost: GitHostFor = async () => ({ requests: async query => ({ ok: true, requests: query.branch === undefined ? [theirs] : [] }) })
  const found = await readSessionPr('/repo-called-on', 'r1', session({ pr: { number: 3893, url: theirs.url } }), undefined, deps(gitHost))
  assert.equal(found?.pr?.state, 'MERGED')
})

test("with none recorded, the branch's open request is the session's, or one opened since the session started; an older closed one is a predecessor's", async () => {
  const startedAt = '2026-08-21T09:00:00Z'
  assert.equal((await readSessionPr('/repo-open', 'r1', session({ startedAt }), undefined, deps(hostAnswering([REQUEST]).gitHost)))?.pr?.number, 7)
  const older: GitHostRequest = { ...REQUEST, state: 'closed', createdAt: '2026-08-20T10:00:00Z' }
  assert.equal((await readSessionPr('/repo-older', 'r1', session({ startedAt }), undefined, deps(hostAnswering([older]).gitHost)))?.pr, undefined)
})

test("a contributor's request checked out as `gh pr checkout` does is the branch's, by the name it pushes to, once merged nothing is offered for it", async () => {
  // As session 2026-12-05T13-15-02-367Z had vike #3832: its branch `pr-3832` pushed to the contributor's `codex/literal-hash-fragment-links`, at their fork's address.
  const tip = HANDOFF.commits[0]!.sha
  const merged: GitHostRequest = { ...REQUEST, number: 3832, url: 'https://github.com/o/r/pull/3832', state: 'merged', branch: 'codex/fix', head: tip, createdAt: '2026-08-20T10:00:00Z' }
  const asked: (string | undefined)[] = []
  const gitHost: GitHostFor = async () => ({ requests: async query => (asked.push(query.branch), { ok: true, requests: query.branch === 'codex/fix' ? [merged] : [] }) })
  const config: Record<string, string> = { 'branch.pr-3832.remote': 'https://github.com/contributor/r.git', 'branch.pr-3832.merge': 'refs/heads/codex/fix' }
  const git: GitRunner = async args => {
    const value = args[0] === 'config' ? config[args[2] ?? ''] : undefined
    if (value === undefined) throw new Error('not set')
    return `${value}\n`
  }
  const prSession = session({ branch: 'pr-3832', startedAt: '2026-08-21T09:00:00Z' })
  const found = await readSessionPr('/repo-checked-out', 'r1', prSession, undefined, { ...deps(gitHost), git })
  assert.deepEqual(asked, ['pr-3832', 'codex/fix'])
  assert.equal(found?.pr?.number, 3832, 'opened before the session started, and the branch is its head all the same')
  assert.deepEqual(await prHandoffOf(found, noCarries), { pr: found?.pr }, 'no Open PR')

  // A request of that name whose head is none of the branch's commits is someone else's.
  const other = { ...merged, head: 'f'.repeat(40) }
  const unrelated: GitHostFor = async () => ({ requests: async query => ({ ok: true, requests: query.branch === 'codex/fix' ? [other] : [] }) })
  assert.equal((await readSessionPr('/repo-unrelated', 'r1', prSession, undefined, { ...deps(unrelated), git }))?.pr, undefined)

  // A branch that tracks origin's main asks GitHub for no request of main's.
  config['branch.pr-3832.remote'] = 'origin'
  config['branch.pr-3832.merge'] = 'refs/heads/main'
  asked.length = 0
  await readSessionPr('/repo-tracks-main', 'r1', prSession, undefined, { ...deps(gitHost), git })
  assert.deepEqual(asked, ['pr-3832'])
})

test('a repository not on GitHub asks GitHub for nothing, and a session with no branch and nothing landed has nothing to read', async () => {
  const { gitHost, reads } = hostAnswering([REQUEST])
  const found = await readSessionPr('/repo-elsewhere', 'r1', session({}), undefined, { ...deps(gitHost), onGithub: async () => false })
  assert.equal(found?.onGithub, false)
  assert.equal(found?.pr, undefined)
  assert.equal(reads(), 0)
  assert.equal(await readSessionPr('/repo-none', 'r1', session({}), undefined, { ...deps(gitHost), branch: async () => undefined }), undefined)
})

test("the requests read before the session ended are read again: they cannot know of the one it opened on its way out", async () => {
  const { gitHost, reads } = hostAnswering([REQUEST])
  await readSessionPr('/repo-ended', 'r1', session({}), undefined, deps(gitHost))
  assert.equal(reads(), 1)
  // The same read again, the session not ended later than it: the answer kept is the answer.
  await readSessionPr('/repo-ended', 'r1', session({ endedAt: '2000-01-01T00:00:00Z' }), undefined, deps(gitHost))
  assert.equal(reads(), 1)
  await readSessionPr('/repo-ended', 'r1', session({ endedAt: new Date(Date.now() + 60_000).toISOString() }), undefined, deps(gitHost))
  assert.equal(reads(), 2)
})

test('a GitHub slower than the cache waits for is asked once: its answer is kept for the next read', async () => {
  let reads = 0
  const slow: GitHostFor = async () => ({ requests: async () => (reads++, await new Promise(resolve => setTimeout(resolve, 300)), { ok: true, requests: [REQUEST] }) })
  assert.equal((await readSessionPr('/repo-slow', 'r1', session({}), undefined, deps(slow)))?.pr?.number, 7)
  assert.equal((await readSessionPr('/repo-slow', 'r1', session({}), undefined, deps(slow)))?.pr?.number, 7)
  assert.equal(reads, 1)
})

test('a GitHub that does not answer is no "none": no request is offered, the read after it asks again, and a good answer is kept over a failed one', async () => {
  let answer: 'refuse' | 'one' = 'refuse'
  let reads = 0
  const flaky: GitHostFor = async () => ({ requests: async () => (reads++, answer === 'refuse' ? { ok: false as const, error: 'gh: connection reset' } : { ok: true as const, requests: [REQUEST] }) })
  const failed = await readSessionPr('/repo-flaky', 'r1', session({}), undefined, deps(flaky))
  assert.equal(failed?.unread, true)
  assert.equal(failed?.pr, undefined)
  // As session 2026-11-26T00-43-44-681Z showed: its copy's open PR #10 read as none, and the bar offered Open PR.
  assert.deepEqual(await prHandoffOf(failed, noCarries), {})
  answer = 'one'
  const next = await readSessionPr('/repo-flaky', 'r1', session({}), undefined, deps(flaky))
  assert.equal(next?.pr?.number, 7)
  assert.equal(next?.unread, undefined)
  assert.ok(reads >= 3, 'the failed read was kept for nobody')
})

test("a request opened here is the branch's at once, though GitHub's list does not have it yet; closed here, it is closed; GitHub's word again once the hold is over", async () => {
  // As #50 showed on 11-26: opened, and the next read of the list, a second later, had none.
  const { gitHost } = hostAnswering([])
  holdRequest('/repo-held', 'agent/fix', OPEN)
  const opened = await readSessionPr('/repo-held', 'r1', session({}), undefined, deps(gitHost))
  assert.equal(opened?.pr?.number, 7)
  assert.deepEqual(await prHandoffOf(opened, noCarries), { pr: opened!.pr, merge: true })
  // Closed here while the list still says open.
  const listing = hostAnswering([REQUEST])
  holdRequest('/repo-held-close', 'agent/fix', { ...OPEN, state: 'CLOSED', createdAt: REQUEST.createdAt! })
  const closed = await readSessionPr('/repo-held-close', 'r1', session({ startedAt: '2026-08-21T09:00:00Z' }), undefined, deps(listing.gitHost))
  assert.equal(closed?.pr?.state, 'CLOSED')
  // The hold is over: GitHub's list says.
  holdRequest('/repo-held-over', 'agent/fix', OPEN, Date.now() - HELD_MS - 1)
  assert.equal((await readSessionPr('/repo-held-over', 'r1', session({}), undefined, deps(hostAnswering([]).gitHost)))?.pr, undefined)
})

test('a request a press opens is read from GitHub there and then, and one it cannot read is a refusal, never "none"', async () => {
  const refusing: GitHostFor = async () => ({ requests: async () => ({ ok: false, error: 'gh: not authenticated' }) })
  await assert.rejects(readSessionPr('/repo-fresh', 'r1', session({}), undefined, { ...deps(refusing), fresh: true }), /not authenticated/)
})

test('a request of one commit is titled by the session and says what changed: the commit, what its message says past its subject, how many files', async () => {
  const git: GitRunner = async args => (args[0] === 'log' ? 'Fix the thing\n\nIt was broken.\n\nCloses #12\nCo-Authored-By: Claude <noreply@anthropic.com>\n' : '')
  const one = { ...HANDOFF, commits: [HANDOFF.commits[0]!] }
  assert.deepEqual(await requestText('/repo', 'r1', one, { title: 'Fix the login page' }, git), {
    title: 'Fix the login page',
    body: '- Second\n\nIt was broken.\n\nCloses #12\n\n1 file changed, +3 −1.\n\nOpened from OpenAgent session `r1`.',
  })
  // No session title: the commit's subject, cut short; a message git cannot read says nothing more.
  const long = { ...one, commits: [{ ...one.commits[0]!, subject: 'A long session opens on its last messages, and reads the rest a batch at a time on a scroll up' }] }
  assert.deepEqual(await requestText('/repo', 'r1', long, {}, async () => Promise.reject(new Error('no'))), {
    title: 'A long session opens on its last messages, and reads the rest a batch…',
    body: '- A long session opens on its last messages, and reads the rest a batch at a time on a scroll up\n\n1 file changed, +3 −1.\n\nOpened from OpenAgent session `r1`.',
  })
})

test('a request of several commits is titled by the session, else the name its branch was given, never the session id an unnamed branch carries; its commits listed oldest first', async () => {
  const id = '2026-12-02T22-56-44-125Z'
  assert.deepEqual(await requestText('/repo', id, { ...HANDOFF, name: id }, { title: 'Fix the login' }), { title: 'Fix the login', body: `- First\n- Second\n\n1 file changed, +3 −1.\n\nOpened from OpenAgent session \`${id}\`.` })
  assert.equal((await requestText('/repo', 'r1', { ...HANDOFF, name: 'fix-the-login' })).title, 'fix-the-login')
  assert.equal((await requestText('/repo', id, { ...HANDOFF, name: id })).title, 'agent/fix')
})

test("a copy's request other than its branch's is read by its copy and its number, where the copy is, by the branch its record names (#2577)", async () => {
  const url = 'https://github.com/vikejs/vike/pull/3858'
  const asked: string[] = []
  const gitHost: GitHostFor = async cwd => ({
    requests: async query => (asked.push(`${cwd} ${query.branch ?? ''}`), { ok: true, requests: [{ number: 3858, url, state: 'open', title: 'Hydrate the previous page context', draft: false, branch: 'agent-previous-page-context-hydration', head: '', createdAt: '2026-12-08T08:00:00Z' }] }),
  })
  const session = sessionSummary({ copyPrs: [{ repo: 'vike', number: 3857, url: 'https://github.com/vikejs/vike/pull/3857' }, { repo: 'vike', number: 3858, url, branch: 'agent-previous-page-context-hydration' }] })
  const read = await readEarlierPr('/projects/none', session, 3858, gitHost, { repo: 'vike', cwd: '/sessions/s1/vike' })
  assert.deepEqual([read?.pr.number, read?.pr.state, read?.cwd, read?.branch], [3858, 'OPEN', '/sessions/s1/vike', 'agent-previous-page-context-hydration'])
  assert.ok(asked.includes('/sessions/s1/vike agent-previous-page-context-hydration'))
  assert.equal(await readEarlierPr('/projects/none', session, 3858, gitHost, { repo: 'other', cwd: '/sessions/s1/other' }), undefined, "another copy's number is nothing")
  assert.equal(await readEarlierPr('/projects/none', session, 3858, gitHost), undefined, "nor is it the project's")
})
