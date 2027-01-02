import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { PROJECTS, settingsIn, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { AppContext } from '@openagt/ui/plugin'
import type { RpcHost } from '@openagt/ui/rpc'
import { AUTO_REPLY, OTHER_REPOS, TRIGGERS, autoReplyIn, countsAfter } from './auto-reply.js'
import { unheardDeps } from './module.js'
import { autoReplies, saveAutoReply } from './server.js'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking, in each repo.

const ON = '2027-01-02T10:00:00.000Z'
const AGAIN = '2027-01-02T12:00:00.000Z'

test('nothing counts in a repo until a person switches auto reply on there, then everything does, from then on, but for what they unticked', () => {
  for (const trigger of TRIGGERS) {
    assert.equal(countsAfter(trigger, {}), Infinity)
    assert.equal(countsAfter(trigger, { on: ON }), Date.parse(ON))
  }
  assert.equal(countsAfter('checks', { on: ON, boxes: { checks: false } }), Infinity)
  assert.equal(countsAfter('merges', { on: ON, boxes: { checks: false } }), Date.parse(ON))
  assert.equal(countsAfter('checks', { on: ON, boxes: { checks: AGAIN } }), Date.parse(AGAIN))
  assert.equal(countsAfter('checks', { on: AGAIN, boxes: { checks: ON } }), Date.parse(AGAIN), 'switched off and on since')
  assert.equal(countsAfter('checks', { boxes: { checks: AGAIN } }), Infinity)
})

test('what is saved and not valid reads as not set', () => {
  assert.deepEqual(AUTO_REPLY.parse({ 'github.com/o/r': { on: 'yes', boxes: { checks: false, merges: 'soon', issues: AGAIN, stars: false } }, other: true }), { 'github.com/o/r': { boxes: { checks: false, issues: AGAIN } }, other: {} })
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

test("the page switches auto reply on and off for a project's repo, and each box apart, all kept, also when saved at the same moment; a clone of the repo has it, however it was cloned", async () => {
  const [dir, bare] = [await clone('git@github.com:Me/Shop.git'), await clone()]
  try {
    const repo = 'github.com/me/shop'
    const host = hostWith([{ id: 'shop', remote: repo }, { id: 'local' }])
    assert.deepEqual(await autoReplies(host, {}), {})
    await saveAutoReply(host, { repo, on: true })
    await Promise.all([saveAutoReply(host, { repo, trigger: 'checks', on: false }), saveAutoReply(host, { repo, trigger: 'merges', on: false }), saveAutoReply(host, { repo: OTHER_REPOS, on: true })])
    const saved = await autoReplies(host, {})
    assert.deepEqual(Object.keys(saved).sort(), [repo, OTHER_REPOS])
    assert.deepEqual(saved[repo]!.boxes, { checks: false, merges: false })
    assert.deepEqual(await autoReplyIn(dir, host.settings), saved[repo])
    assert.deepEqual(await autoReplyIn(bare, host.settings), {}, 'no repo, no auto reply')

    await saveAutoReply(host, { repo, trigger: 'checks', on: true })
    const since = (await autoReplies(host, {}))[repo]!
    assert.ok(Date.parse(since.boxes!.checks as string) >= Date.parse(since.on!), 'ticked again, from now on')
    await saveAutoReply(host, { repo, on: false })
    const off = (await autoReplies(host, {}))[repo]!
    assert.deepEqual([off.on, off.boxes!.merges], [undefined, false], 'its boxes stay for the next time')
  } finally {
    await Promise.all([dir, bare].map(one => rm(one, { recursive: true, force: true })))
  }
})

test("a repo that is no project's of this computer, or what is no box, is refused", async () => {
  const host = hostWith([{ id: 'shop', remote: 'github.com/me/shop' }])
  for (const input of [{ repo: 'github.com/eve/evil', on: true }, { repo: 'github.com/me/shop', trigger: 'stars', on: true }, { repo: 'github.com/me/shop', on: 'yes' }, { repo: OTHER_REPOS, trigger: 'commits', on: true }]) {
    await assert.rejects(async () => saveAutoReply(host, input as Parameters<typeof saveAutoReply>[1]), /Auto reply has no such repo or box/)
  }
  assert.deepEqual(await autoReplies(host, {}), {})
})

test("the commits pushed to an agent's pull request count as the other repos are set on a repo that is no project's, and never on a project's whose GitHub replies are off", async () => {
  const dir = await clone('https://github.com/me/shop')
  try {
    const settings = settingsIn(memoryStore())
    const deps = unheardDeps({ settings, projects: async () => [] } as unknown as AppContext)
    assert.equal(await deps.commitsAfter('brillout/json-serializer'), Infinity)
    await settings.set(AUTO_REPLY, { [OTHER_REPOS]: { on: ON }, 'github.com/me/shop': { on: ON } })
    await settings.set(PROJECTS, [{ id: 'shop', path: dir, addedAt: ON }])
    assert.equal(await deps.commitsAfter('brillout/json-serializer'), Date.parse(ON))
    assert.equal(await deps.commitsAfter('Me/Shop'), Infinity)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
