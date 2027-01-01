import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionSummary } from '@openagt/sessions'
import type { BranchAhead } from './branch-ahead.js'
import { unpublishedItems, unpublishedSessions, withCopies, type AheadOf, type CopyWork } from './unpublished.js'

// #860: a finished session whose work never left this computer, as what waits on the person says it.

const session = (over: Partial<SessionSummary> = {}): SessionSummary => ({ id: 'r1', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-add-cart', ...over })

/** A session's branch with work on it that never left the computer, as the read counts it. */
const ahead = (over: Partial<BranchAhead> = {}): BranchAhead => ({ branch: 'agent-add-cart', exists: true, agent: true, ahead: 1, hasRemote: true, pushed: false, gone: false, merged: false, uncommitted: 0, ...over })

/** A read answering from `state`, one answer per branch asked, recording what it was asked. */
const counting = (state: (branch: string, from?: string) => BranchAhead | undefined, asked: [string[], string | undefined][] = []): AheadOf => async (branches, from) => {
  asked.push([[...branches], from])
  return branches.flatMap(branch => state(branch, from) ?? [])
}

const itemsOf = async (sessions: SessionSummary[], read: AheadOf) => unpublishedItems(sessions, await unpublishedSessions(sessions, read))

test('a finished session with commits never pushed needs a push; one that left files uncommitted needs a commit first', async () => {
  assert.deepEqual(await itemsOf([session()], counting(branch => ahead({ branch, ahead: 2 }))), [
    { kind: 'waiting', scope: 'session', session: 'r1', id: 'unpushed:r1', words: 'Needs push', detail: '2 commits', mark: 'branch', title: 'add the cart', since: '2026-07-16T01:00:00Z' },
  ])
  assert.deepEqual(
    (await itemsOf([session()], counting(branch => ahead({ branch, ahead: 3, uncommitted: 1 })))).map(item => [item.id, item.words, item.detail, item.mark]),
    [['uncommitted:r1', 'Needs commit', '1 file', 'changes']],
  )
})

test('nothing waits when the work already went somewhere, or has nowhere to go, or is no session of its own', async () => {
  for (const state of [{ pushed: true }, { merged: true }, { gone: true }, { hasRemote: false }, { ahead: 0 }, { agent: false }, { exists: false }]) {
    assert.deepEqual(await itemsOf([session()], counting(branch => ahead({ branch, ...state }))), [], JSON.stringify(state))
  }
  // A session with a pull request: its request is what waits.
  assert.deepEqual(await itemsOf([session({ pr: { number: 4, url: 'u' } })], counting(branch => ahead({ branch }))), [])
})

test('a working session is still writing its branch; one waiting on its question leaves its files as they are', async () => {
  assert.deepEqual(await itemsOf([session({ status: 'working' })], counting(branch => ahead({ branch, uncommitted: 2 }))), [])
  assert.deepEqual((await itemsOf([session({ status: 'waiting' })], counting(branch => ahead({ branch, ahead: 1, uncommitted: 2 })))).map(item => item.id), ['unpushed:r1'])
})

test("a checkout's uncommitted files are the newest session's on its branch: a session continued on an earlier one's branch does not charge the earlier one", async () => {
  const earlier = session({ id: 'r1', startedAt: '2026-07-16T00:00:00Z' })
  const later = (status: SessionSummary['status']) => session({ id: 'r2', startedAt: '2026-07-16T02:00:00Z', status })
  const read = counting(branch => ahead({ branch, ahead: 0, uncommitted: 2 }))
  assert.deepEqual((await itemsOf([earlier, later('done')], read)).map(item => item.id), ['uncommitted:r2'])
  assert.deepEqual(await itemsOf([earlier, later('working')], read), [], 'the newest is still at work there')
})

test('a session started from another branch is counted from the commit its own work begins at; the sessions started from the default branch share one read', async () => {
  const asked: [string[], string | undefined][] = []
  const sessions = [session({ id: 'a', branch: 'agent-a' }), session({ id: 'b', branch: 'agent-b' }), session({ id: 'c', branch: 'agent-c', options: { 'git-branches': { base: 'dev' } }, facts: { 'git-branches': { baseCommit: 'abc' } } })]
  await unpublishedSessions(sessions, counting(branch => ahead({ branch }), asked))
  assert.deepEqual(asked, [[['agent-a', 'agent-b'], undefined], [['agent-c'], 'abc']])
})

test('a read that does not answer for every branch asked fails, never "nothing waits"', async () => {
  await assert.rejects(unpublishedSessions([session(), session({ id: 'r2', branch: 'agent-other' })], counting(branch => (branch === 'agent-other' ? undefined : ahead({ branch })))), /not all read/)
})

test("the item is titled by the session's own name, else what was asked, else the branch", async () => {
  const titled = async (over: Partial<SessionSummary>) => (await itemsOf([session(over)], counting(branch => ahead({ branch }))))[0]?.title
  assert.equal(await titled({ title: 'Add the cart' }), 'Add the cart')
  assert.equal(await titled({}), 'add the cart')
  assert.equal(await titled({ prompt: '' }), 'agent-add-cart')
})

test("a session's mark counts its copies of other repositories too: their files left uncommitted and their commits never pushed, beside the project's", async () => {
  const withRepos = session({ options: { 'git-branches': { repos: [{ name: 'site', from: '/repos/site' }, { name: 'api', from: '/repos/api' }] } } })
  const work = { site: { pendingFiles: ['a.ts', 'b.ts'], commits: [], pushed: false, hasRemote: true, merged: false }, api: { pendingFiles: [], commits: [{}, {}, {}], pushed: false, hasRemote: true, merged: false } } as never as Record<string, CopyWork>
  const own = new Map([['r1', { branch: 'agent-add-cart', commits: 0, uncommitted: 1 }]])
  const summed = await withCopies(own, [withRepos], async () => ['site', 'api'], async (_run, repo) => work[repo])
  assert.deepEqual(summed.get('r1'), { branch: 'agent-add-cart', commits: 3, uncommitted: 3 })
  assert.deepEqual(unpublishedItems([withRepos], summed).map(item => [item.words, item.detail]), [['Needs commit', '3 files']])
  // A copy with a pull request waits on it, not on a push; a session with no copies, or still working, is not asked.
  const requested = { ...withRepos, copyPrs: [{ repo: 'api', number: 7, url: 'u7' }] }
  assert.deepEqual((await withCopies(new Map(), [requested], async () => ['api'], async (_run, repo) => work[repo])).get('r1'), undefined)
  let asked = 0
  await withCopies(new Map(), [session(), { ...withRepos, status: 'working' }], async () => (asked++, ['site']), async () => work.site)
  assert.equal(asked, 0)
})

test('work the person discarded waits no more, the branch as it was then; a commit made on it since waits again', async () => {
  const tip = 'a'.repeat(40)
  const discarded = session({ facts: { 'git-branches': { setAside: [tip] } } })
  assert.deepEqual(await itemsOf([discarded], counting(branch => ahead({ branch, tip }))), [])
  assert.deepEqual((await itemsOf([discarded], counting(branch => ahead({ branch, tip: 'b'.repeat(40), ahead: 2 })))).map(item => [item.words, item.detail]), [['Needs push', '2 commits']])
  // Files left uncommitted since are new work too: they are not the commits that were discarded.
  assert.deepEqual((await itemsOf([discarded], counting(branch => ahead({ branch, tip, uncommitted: 1 })))).map(item => [item.words, item.detail]), [['Needs commit', '1 file']])
  // Another session's discard is not this one's.
  assert.deepEqual((await itemsOf([session({ id: 'r2' }), discarded], counting(branch => ahead({ branch, tip })))).map(item => item.session), ['r2'])
})

test("a copy's commits the person discarded wait no more either, until a commit is made on it", async () => {
  const tip = 'c'.repeat(40)
  const withRepo = (setAside: string[]) => session({ options: { 'git-branches': { repos: [{ name: 'api', from: '/repos/api' }] } }, facts: { 'git-branches': { setAside } } })
  const held = (sha: string) => ({ pendingFiles: [], commits: [{ sha, short: sha.slice(0, 7), subject: 'x' }], pushed: false, hasRemote: true, merged: false }) as CopyWork
  assert.equal((await withCopies(new Map(), [withRepo([tip])], async () => ['api'], async () => held(tip))).get('r1'), undefined)
  assert.deepEqual((await withCopies(new Map(), [withRepo([tip])], async () => ['api'], async () => held('d'.repeat(40)))).get('r1'), { branch: 'agent-add-cart', commits: 1, uncommitted: 0 })
})
