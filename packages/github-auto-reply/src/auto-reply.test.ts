import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { settingsIn, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { AppContext } from '@openagt/ui/plugin'
import type { RpcHost } from '@openagt/ui/rpc'
import { AUTO_REPLY, NEW, autoReplyIn, countsAfter, startsAfter, type AutoReplyChange } from './auto-reply.js'
import { unheardDeps } from './module.js'
import { autoReply, saveAutoReply } from './server.js'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking.

const ON = '2027-01-02T10:00:00.000Z'
const AGAIN = '2027-01-02T12:00:00.000Z'

test('nothing opened in a repo counts until a person switches auto reply on there, then everything does, from then on, but for what they unticked', () => {
  for (const box of NEW) {
    assert.equal(startsAfter(box, {}), Infinity)
    assert.equal(startsAfter(box, { on: ON }), Date.parse(ON))
  }
  assert.equal(startsAfter('issues', { on: ON, boxes: { issues: false } }), Infinity)
  assert.equal(startsAfter('discussions', { on: ON, boxes: { issues: false } }), Date.parse(ON))
  assert.equal(startsAfter('issues', { on: ON, boxes: { issues: AGAIN } }), Date.parse(AGAIN))
  assert.equal(startsAfter('issues', { on: AGAIN, boxes: { issues: ON } }), Date.parse(AGAIN), 'switched off and on since')
  assert.equal(startsAfter('issues', { boxes: { issues: AGAIN } }), Infinity)
})

test("what happens on an agent's pull request counts until a person unticks its box, and once they tick it again, from then on", () => {
  assert.deepEqual([countsAfter(undefined), countsAfter(false), countsAfter(AGAIN)], [-Infinity, Infinity, Date.parse(AGAIN)])
})

test('what is saved and not valid reads as not set', () => {
  assert.deepEqual(AUTO_REPLY.parse({ repos: { 'github.com/o/r': { on: 'yes', boxes: { issues: false, discussions: AGAIN, agentIssues: 'soon', stars: false } }, torn: true }, followUps: { checks: false, merges: 'soon', commits: AGAIN, issues: false } }), {
    repos: { 'github.com/o/r': { boxes: { issues: false, discussions: AGAIN } }, torn: {} },
    followUps: { checks: false, commits: AGAIN },
  })
  assert.deepEqual(AUTO_REPLY.parse({ repos: [], followUps: 'all' }), { repos: {}, followUps: {} })
  assert.equal(AUTO_REPLY.parse([]), undefined)
})

/** A clone of `remote` at a folder of its own. */
async function clone(remote?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-'))
  const git = nodeGitRunner()
  await git(['init', '-q'], dir)
  if (remote !== undefined) await git(['remote', 'add', 'origin', remote], dir)
  return dir
}

const hostWith = (projects: Partial<ProjectRef>[]): RpcHost => ({ settings: settingsIn(memoryStore()), projects: async () => projects }) as RpcHost

test("the page switches auto reply on and off for a project's repo, each box of it, and each box of agents' pull requests, all kept, also when saved at the same moment; a clone of the repo has it, however it was cloned", async () => {
  const [dir, bare] = [await clone('git@github.com:Me/Shop.git'), await clone()]
  try {
    const repo = 'github.com/me/shop'
    const host = hostWith([{ id: 'shop', remote: repo }, { id: 'local' }])
    assert.deepEqual(await autoReply(host, {}), { repos: {}, followUps: {} })
    await saveAutoReply(host, { repo, on: true })
    await Promise.all([saveAutoReply(host, { repo, box: 'agentIssues', on: false }), saveAutoReply(host, { repo, box: 'issues', on: false }), saveAutoReply(host, { followUp: 'merges', on: false })])
    const saved = await autoReply(host, {})
    assert.deepEqual([Object.keys(saved.repos), saved.repos[repo]!.boxes, saved.followUps], [[repo], { agentIssues: false, issues: false }, { merges: false }])
    assert.deepEqual(await autoReplyIn(dir, host.settings), saved.repos[repo])
    assert.deepEqual(await autoReplyIn(bare, host.settings), {}, 'no repo, no auto reply')

    await saveAutoReply(host, { repo, box: 'issues', on: true })
    await saveAutoReply(host, { followUp: 'merges', on: true })
    const since = await autoReply(host, {})
    const on = Date.parse(since.repos[repo]!.on!)
    assert.ok(Date.parse(since.repos[repo]!.boxes!.issues as string) >= on && Date.parse(since.followUps.merges as string) >= on, 'ticked again, from now on')
    await saveAutoReply(host, { repo, on: false })
    const off = (await autoReply(host, {})).repos[repo]!
    assert.deepEqual([off.on, off.boxes!.agentIssues], [undefined, false], 'its boxes stay for the next time')
  } finally {
    await Promise.all([dir, bare].map(one => rm(one, { recursive: true, force: true })))
  }
})

test("a repo that is no project's of this computer, or what is no box, is refused", async () => {
  const repo = 'github.com/me/shop'
  const host = hostWith([{ id: 'shop', remote: repo }])
  for (const change of [{ repo: 'github.com/eve/evil', on: true }, { repo, box: 'checks', on: true }, { repo, on: 'yes' }, { on: true }, { followUp: 'issues', on: false }, { followUp: 'checks' }]) {
    await assert.rejects(async () => saveAutoReply(host, change as AutoReplyChange), /Auto reply has no such repo or box/)
  }
  assert.deepEqual(await autoReply(host, {}), { repos: {}, followUps: {} })
})

test("the commits pushed to an agent's pull request on a repo no project reads count until a person unticks their box", async () => {
  const settings = settingsIn(memoryStore())
  const { commitsAfter } = unheardDeps({ settings, projects: async () => [] } as unknown as AppContext)
  assert.equal(await commitsAfter(), -Infinity)
  await settings.set(AUTO_REPLY, { repos: {}, followUps: { commits: false } })
  assert.equal(await commitsAfter(), Infinity)
})
