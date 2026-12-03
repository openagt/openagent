import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computerRpcHost } from '@openagt/hooks/testing'
import { sessionAccount } from '../server.js'
import { liveDir } from './live-card.js'
import { logCardFile } from '../session-log.js'
import { nodeGitRunner, worktreePath } from '@openagt/git-branches'
import type { AnyDiaryLine } from '../record.js'
import { writeRun } from '../record-store.js'
import { testLogins } from './run-test-support.js'
import { accountWithRoom, limitStopIn, limitStopOf } from './limit-stop.js'

// A session its coding agent's usage limit stopped: read from the end of its diary, with when the
// limit resets and the account of the computer's with room now, so its page says so and offers to
// go on (session 2026-12-03T02-38-28-716Z sat nine hours on "claude-code exited (1)").

const RESETS = Date.parse('2026-12-03T06:00:00.000Z')
const ID = '2026-12-03T02-38-28-716Z'

/** A turn's lines as Claude Code's limit ended it: a step, the quota used up, its words, and the exit. */
const stopped: AnyDiaryLine[] = [
  { kind: 'start', prompt: 'fix the bugs' },
  { kind: 'rate-limit', limit: { status: 'allowed_warning', window: 'five_hour', resetsAt: RESETS } },
  { kind: 'action', label: 'Bash', detail: 'grep -n key= App.tsx' },
  { kind: 'rate-limit', limit: { status: 'rejected', window: 'five_hour', resetsAt: RESETS, windows: [{ window: 'five_hour', percentUsed: 100, resetsAt: RESETS }] } },
  { kind: 'said', text: "You've hit your 5-hour limit · resets 7am (Europe/Budapest)" },
  { kind: 'error', message: "You've hit your 5-hour limit · resets 7am (Europe/Budapest)" },
  { kind: 'ended', status: 'failed', detail: 'claude-code exited (1)' },
]

test('a turn that ended failed on a used-up quota is a stop at the limit, with the window and its reset', () => {
  assert.deepEqual(limitStopIn(stopped), { window: 'five_hour', resetsAt: RESETS })
  assert.deepEqual(limitStopIn([...stopped, { kind: 'cost', usd: 1 }]), { window: 'five_hour', resetsAt: RESETS }, 'what is written after the end is not the turn')
})

test('a turn that failed otherwise, went on after, or is still at work is no stop at the limit', () => {
  const failedElsewise = stopped.filter(line => !(line.kind === 'rate-limit' && (line['limit'] as { status: string }).status === 'rejected'))
  assert.equal(limitStopIn(failedElsewise), undefined, 'a crash under a quota only running low')
  assert.equal(limitStopIn([...stopped, { kind: 'start', prompt: 'the limit has reset, continue' }]), undefined, 'a message after it: it went on')
  assert.equal(limitStopIn([...stopped.slice(0, -1), { kind: 'ended', status: 'stopped' }]), undefined, 'the person stopped it')
  assert.equal(limitStopIn(stopped.slice(0, -3)), undefined, 'still at work')
  assert.equal(limitStopIn([{ kind: 'rate-limit', limit: { status: 'rejected', window: 'five_hour', resetsAt: RESETS } }, { kind: 'start', prompt: 'go on' }, { kind: 'ended', status: 'failed' }]), undefined, 'an earlier turn hit it')
})

async function accountsHome(accounts: unknown[]): Promise<{ env: NodeJS.ProcessEnv; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'limit-stop-accounts-'))
  await writeFile(join(dir, 'openagent-claude-accounts.json'), JSON.stringify({ accounts }))
  return { env: { XDG_CONFIG_HOME: dir }, dir }
}

test('another account with room is offered at once; one at its limit, or a computer with one account, is not', async () => {
  const now = RESETS - 3 * 3_600_000
  const one = await accountsHome([{ name: 'Mine' }])
  const two = await accountsHome([{ name: 'Mine', limitedUntil: RESETS }, { name: 'Work', login: 'work' }])
  const full = await accountsHome([{ name: 'Mine', limitedUntil: RESETS }, { name: 'Work', login: 'work', windows: [{ window: 'five_hour', percentUsed: 100, resetsAt: RESETS + 1 }] }])
  try {
    assert.equal(accountWithRoom(testLogins('claude'), now, undefined, one.env), undefined, 'the one account is the one that stopped')
    assert.equal(accountWithRoom(testLogins('claude'), now, undefined, two.env), 'Work')
    assert.equal(accountWithRoom(testLogins('claude'), now, undefined, full.env), undefined, 'its last turn said its window is used up')
    assert.equal(accountWithRoom(testLogins('claude'), RESETS + 1, undefined, two.env), 'Mine', 'past its reset, the first is free again')
  } finally {
    for (const { dir } of [one, two, full]) await rm(dir, { recursive: true, force: true })
  }
})

test("a recorded run its limit stopped is read from its record's diary; another run is not", async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'limit-stop-repo-')))
  const accounts = await accountsHome([{ name: 'Mine', limitedUntil: RESETS }, { name: 'Work', login: 'work' }])
  try {
    await git(['init', '-b', 'main'], root)
    await git(['config', 'user.email', 'dev@example.com'], root)
    const card = { id: ID, startedAt: '2026-12-03T02:38:28.716Z', driver: 'claude-code' }
    // A long session: the turn's end is all that is read of it.
    const long: AnyDiaryLine[] = Array.from({ length: 4_000 }, (_, n) => ({ kind: 'output', id: `t${n}`, text: 'x'.repeat(200) }))
    await writeRun(root, { ...card, status: 'failed' }, [...long, ...stopped])
    const deps = { now: () => RESETS - 60_000, logins: async () => ({ ...testLogins('claude'), service: 'Claude' }), env: accounts.env }
    assert.deepEqual(await limitStopOf(root, ID, deps), { window: 'five_hour', resetsAt: RESETS, agent: 'Claude', roomOn: 'Work' })

    const other = '2026-12-03T02-40-00-000Z'
    await writeRun(root, { ...card, id: other, status: 'failed' }, [{ kind: 'start', prompt: 'x' }, { kind: 'ended', status: 'failed', detail: 'claude-code exited (1)' }])
    assert.equal(await limitStopOf(root, other, deps), undefined, 'a failure of another kind')
    const done = '2026-12-03T02-41-00-000Z'
    await writeRun(root, { ...card, id: done, status: 'done' }, stopped)
    assert.equal(await limitStopOf(root, done, deps), undefined, 'a run that went on and finished')
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(accounts.dir, { recursive: true, force: true })
  }
})

test("the computer endpoint reads the live account first, then the saved account of a project session", async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'run-account-repo-')))
  try {
    await git(['init', '-b', 'main'], root)
    await git(['config', 'user.email', 'dev@example.com'], root)
    const host = computerRpcHost({ projects: async () => [{ id: 'p', name: 'project', dir: root }] })
    const input = { projectId: 'p', agentId: ID }
    const card = { id: ID, startedAt: '2026-12-03T02:38:28.716Z', driver: 'claude-code' }
    await writeRun(root, { ...card, status: 'done', account: 'Suleiman' }, [])
    assert.equal(await sessionAccount(host, input), 'Suleiman')

    const checkout = worktreePath(root, ID)
    await mkdir(liveDir(checkout), { recursive: true })
    await writeFile(join(liveDir(checkout), logCardFile(ID)), JSON.stringify({ ...card, status: 'running' }))
    assert.equal(await sessionAccount(host, input), 'Suleiman', 'a starting card may not have named its account yet')
    await writeFile(join(liveDir(checkout), logCardFile(ID)), JSON.stringify({ ...card, status: 'running', account: 'Rom' }))
    assert.equal(await sessionAccount(host, input), 'Rom')
    assert.equal(await sessionAccount(host, { ...input, projectId: 'unknown' }), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
