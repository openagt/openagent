import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { dataScopeAt, dataDir, writeFileWhole } from '@openagt/local-data'
import { runCli } from './cli.js'

const git = nodeGitRunner()
// The command reads OPENAGENT_SESSION_ID from the real environment, and the scheduler sets it for every session it
// starts, this test run included: drop it, so only the one test that sets it on purpose sees it.
delete process.env['OPENAGENT_SESSION_ID']
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const

/** A project whose data holds two tickets, plus N worktrees of it acting as agents. */
async function rig(agentCount: number) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-cli-')))
  await git(['init', '-q', '-b', 'main'], root)
  await git(['config', 'user.email', 's@s'], root)
  await git(['config', 'user.name', 's'], root)
  await writeFile(join(root, 'README.md'), '# t\n')
  await git(['add', '-A'], root)
  await git(['commit', '-q', '-m', 'init'], root)
  const tickets = join(await dataDir(await dataScopeAt(root)), 'tickets')
  await writeFileWhole(join(tickets, '2026-08-30_a.md'), 'Priority: 8\n\n# A\n\n## TLDR\n\nThe first.\n')
  await writeFileWhole(join(tickets, '2026-08-29_b.md'), '# B\n')
  await writeFileWhole(join(tickets, '2026-08-29_b.plan.md'), 'Effort: 1\n\n# [Plan] B\n')
  const agents: string[] = []
  for (let i = 0; i < agentCount; i++) {
    const agent = join(root, '.branches', `agent-a${i}`)
    await git(['worktree', 'add', '-q', agent, '-b', `agent-a${i}`], root)
    agents.push(agent)
  }
  /** A file under `tickets/`; none when there is no such file. */
  const file = (name: string) => readFile(join(tickets, name), 'utf8').catch(() => undefined)
  return { root, tickets, agents, file, cleanup: () => rm(root, RETRIED_RM) }
}

/** Run one command, capturing the contract: parsed stdout, stderr lines, exit code. */
async function run(cwd: string, argv: string[], stdin = '') {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, { cwd, stdin: async () => stdin, stdout: line => out.push(line), stderr: line => err.push(line) })
  return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
}

test('reads: list and show, each ticket with its page on the dashboard and its link (#3003), and a missing ticket is a refusal', async () => {
  const { root, agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    const list = await run(a!, ['list'])
    assert.equal(list.code, 0)
    assert.deepEqual(list.json.map((t: { file: string; priority?: string; planned: boolean; effort?: number }) => [t.file, t.priority, t.planned, t.effort]), [
      ['2026-08-30_a.md', '8', false, undefined],
      ['2026-08-29_b.md', undefined, true, 1],
    ])
    // Its page, in the project the agent's checkout is of, by its folder's name; its link to it.
    const page = new RegExp(`^https?://[^/]+/${basename(root).toLowerCase()}/tickets/2026-08-29_b\\.md$`)
    const b = list.json[1] as { url: string; link: string }
    assert.match(b.url, page)
    assert.equal(b.link, `[Ticket](${b.url})`)
    const show = await run(a!, ['show', '2026-08-29_b.md'])
    assert.equal(show.code, 0)
    assert.equal(show.json.ticket.content, '# B\n')
    assert.deepEqual([show.json.ticket.url, show.json.ticket.link], [b.url, b.link])
    assert.match(show.json.plan, /^Effort: 1/)
    assert.equal(show.json.holder, undefined)
    // The ticket may be named by its path too.
    assert.equal((await run(a!, ['show', 'tickets/2026-08-29_b.md'])).code, 0)
    const missing = await run(a!, ['show', '2026-08-28_nope.md'])
    assert.equal(missing.code, 1)
    assert.deepEqual(missing.json, { ok: false, reason: 'no-ticket', file: '2026-08-28_nope.md' })
    assert.match(missing.stderr, /no ticket tickets\/2026-08-28_nope.md/)
    const bad = await run(a!, ['show', '../x.md'])
    assert.equal(bad.json.reason, 'invalid-path')
    // Usage: an unknown command, a wrong argument count.
    const unknown = await run(a!, ['dance'])
    assert.equal(unknown.code, 2)
    assert.equal(unknown.stderr, 'unknown command: dance\nRun `tickets --help` for usage.')
    assert.equal((await run(a!, ['show'])).code, 2)
  } finally {
    await cleanup()
  }
})

test('claim writes the lock naming the holder; the second claimer is refused with the holder; release lifts it', async () => {
  const { agents, file, cleanup } = await rig(2)
  const [a, b] = agents
  try {
    const first = await run(a!, ['claim', '2026-08-30_a.md'])
    assert.equal(first.code, 0)
    assert.deepEqual(first.json, { ok: true, file: 'tickets/2026-08-30_a.md', holder: 'agent-a0', earlier: [] })
    assert.equal(await file('2026-08-30_a.lock.md'), 'CLAIMED: agent-a0\n')
    assert.equal((await git(['status', '--porcelain'], a!)).trim(), '', 'nothing lands in the agent\'s checkout')
    // A second claimer, from another checkout, back to back: refused, told who holds it.
    const second = await run(b!, ['claim', '2026-08-30_a.md'])
    assert.equal(second.code, 1)
    assert.deepEqual(second.json, { ok: false, reason: 'claimed', holder: 'agent-a0', file: '2026-08-30_a.md' })
    assert.match(second.stderr, /claimed by agent-a0/)
    // The holder shows up on the reads.
    const show = await run(b!, ['show', '2026-08-30_a.md'])
    assert.equal(show.json.holder, 'agent-a0')
    assert.equal(show.json.ticket.lockedBy, 'agent-a0')
    // Claiming again yourself is fine: the lock is yours already.
    assert.deepEqual((await run(a!, ['claim', '2026-08-30_a.md'])).json, { ok: true, file: 'tickets/2026-08-30_a.md', holder: 'agent-a0', earlier: [] })
    // Only the holder may release.
    const notMine = await run(b!, ['release', '2026-08-30_a.md'])
    assert.equal(notMine.code, 1)
    assert.deepEqual(notMine.json, { ok: false, reason: 'not-holder', file: '2026-08-30_a.md', holder: 'agent-a0' })
    const mine = await run(a!, ['release', '2026-08-30_a.md'])
    assert.equal(mine.code, 0)
    assert.equal(await file('2026-08-30_a.lock.md'), undefined)
    assert.deepEqual((await run(a!, ['release', '2026-08-30_a.md'])).json, { ok: false, reason: 'no-lock', file: '2026-08-30_a.md' })
    // Now b gets it, and learns a claimed it before, though a's claim is gone.
    assert.deepEqual((await run(b!, ['claim', '2026-08-30_a.md'])).json, { ok: true, file: 'tickets/2026-08-30_a.md', holder: 'agent-a1', earlier: ['agent-a0'] })
    // Released again and claimed a third time: a0's own earlier claim is left out, b's is named.
    assert.equal((await run(b!, ['release', '2026-08-30_a.md'])).code, 0)
    assert.equal((await run(a!, ['release', '2026-08-30_a.md'])).code, 1)
    assert.deepEqual((await run(a!, ['claim', '2026-08-30_a.md'])).json.earlier, ['agent-a1'], 'your own earlier claim is not listed')
    // A ticket that does not exist cannot be claimed.
    assert.equal((await run(b!, ['claim', '2026-08-28_nope.md'])).json.reason, 'no-ticket')
  } finally {
    await cleanup()
  }
})

test('the holder is OPENAGENT_SESSION_ID when the process that started the agent set it, the branch elsewhere, and nobody when detached', async () => {
  const { root, agents, cleanup } = await rig(1)
  const [a] = agents
  const id = '2026-08-30T10-00-00-000Z'
  try {
    // An agent checkout under `.branches/`, as the scheduler lays it out; the folder name means nothing
    // to the command, only the environment and the branch do.
    const wt = join(root, '.branches', `agent-${id}`)
    await git(['worktree', 'add', wt, '-b', `agent-${id}`], root)
    assert.equal((await run(wt, ['claim', '2026-08-30_a.md'])).json.holder, `agent-${id}`, 'no OPENAGENT_SESSION_ID: the branch')
    assert.equal((await run(wt, ['release', '2026-08-30_a.md'])).code, 0)
    process.env['OPENAGENT_SESSION_ID'] = id
    try {
      assert.equal((await run(wt, ['claim', '2026-08-30_a.md'])).json.holder, id)
      // The id survives the session's rename: the environment keeps it, the branch does not.
      await git(['branch', '-m', `agent-${id}`, 'agent-named'], wt)
      assert.equal((await run(wt, ['release', '2026-08-30_a.md'])).json.holder, id)
    } finally {
      delete process.env['OPENAGENT_SESSION_ID']
    }
    // Detached, and nobody said who: nothing to claim as.
    await git(['checkout', '--detach'], a!)
    const detached = await run(a!, ['claim', '2026-08-30_a.md'])
    assert.equal(detached.code, 1)
    assert.deepEqual(detached.json, { ok: false, reason: 'no-identity' })
  } finally {
    await cleanup()
  }
})

test('put writes a ticket, a plan or meta.json from stdin, never a lock; close moves the ticket with its siblings to tickets/closed/', async () => {
  const { agents, tickets, file, cleanup } = await rig(2)
  const [a, b] = agents
  try {
    const put = await run(a!, ['put', '2026-08-31_c.md'], '# C\n')
    assert.deepEqual(put.json, { ok: true, file: 'tickets/2026-08-31_c.md' })
    assert.equal(await file('2026-08-31_c.md'), '# C\n')
    assert.equal((await run(a!, ['put', 'tickets/2026-08-31_c.plan.md'], 'Effort: 2\n\n# [Plan] C\n')).code, 0, 'the tickets/ path form, as a queue entry links it')
    assert.deepEqual((await run(a!, ['meta'])).json, {}, 'no import recorded yet reads as an empty object')
    assert.equal((await run(a!, ['put', 'meta.json'], '{"lastImportedAt":"2026-08-31T00:00:00.000Z"}')).code, 0)
    assert.equal(await file('meta.json'), '{"lastImportedAt":"2026-08-31T00:00:00.000Z"}')
    const meta = await run(a!, ['meta'])
    assert.equal(meta.code, 0)
    assert.deepEqual(meta.json, { lastImportedAt: '2026-08-31T00:00:00.000Z' })
    for (const bad of ['2026-08-31_c.lock.md', '2026-08-31_c.claims.md', '../x.md', 'sub/x.md', 'x.txt']) {
      const refused = await run(a!, ['put', bad], 'x')
      assert.equal(refused.code, 1, bad)
      assert.equal(refused.json.reason, 'invalid-path', bad)
    }
    // The new ticket lists, planned.
    const listed = (await run(a!, ['list'])).json.find((t: { file: string }) => t.file === '2026-08-31_c.md')
    assert.equal(listed.planned, true)
    assert.equal(listed.effort, 2)
    await run(a!, ['claim', '2026-08-31_c.md'])
    // Closing takes the lock with the ticket, so someone else's claim refuses the close.
    await run(b!, ['claim', '2026-08-30_a.md'])
    const theirs = await run(a!, ['close', '2026-08-30_a.md'])
    assert.equal(theirs.code, 1)
    assert.deepEqual(theirs.json, { ok: false, reason: 'not-holder', holder: 'agent-a1', file: '2026-08-30_a.md' })
    const closed = await run(a!, ['close', '2026-08-31_c.md', '--pr', 'https://github.com/o/r/pull/7'])
    assert.deepEqual(closed.json, { ok: true, file: 'tickets/2026-08-31_c.md' })
    const left = await readdir(tickets)
    // b's claim on a.md stands: the close touched c's files only.
    assert.deepEqual(left.sort(), ['2026-08-29_b.md', '2026-08-29_b.plan.md', '2026-08-30_a.claims.md', '2026-08-30_a.lock.md', '2026-08-30_a.md', 'closed', 'meta.json'])
    // Kept, with its plan and who claimed it, its claim lifted; its text says the day it closed and the pull request.
    assert.deepEqual((await readdir(join(tickets, 'closed'))).sort(), ['2026-08-31_c.claims.md', '2026-08-31_c.md', '2026-08-31_c.plan.md'])
    assert.match((await file('closed/2026-08-31_c.md'))!, /^Closed: \d{4}-\d{2}-\d{2}\nPR: \[#7\]\(https:\/\/github\.com\/o\/r\/pull\/7\)\n\n# C\n$/)
    // Out of the list, but shown, as closed, with its plan; never claimed, put back or closed again.
    assert.equal((await run(a!, ['list'])).json.some((t: { file: string }) => t.file === '2026-08-31_c.md'), false)
    const shown = await run(a!, ['show', '2026-08-31_c.md'])
    assert.equal(shown.code, 0)
    assert.deepEqual(shown.json.ticket.closed, { on: (await file('closed/2026-08-31_c.md'))!.slice('Closed: '.length, 'Closed: '.length + 10) })
    assert.deepEqual(shown.json.ticket.pr, { label: '#7', url: 'https://github.com/o/r/pull/7' })
    assert.equal(shown.json.ticket.locked, undefined)
    assert.equal(shown.json.plan, 'Effort: 2\n\n# [Plan] C\n')
    for (const command of ['claim', 'close']) {
      const refused = await run(a!, [command, '2026-08-31_c.md'])
      assert.deepEqual(refused.json, { ok: false, reason: 'closed', file: '2026-08-31_c.md' }, command)
      assert.equal(refused.stderr, 'tickets/2026-08-31_c.md is closed already: its work is done, or not wanted')
    }
  } finally {
    await cleanup()
  }
})

test('put with nothing on its input is refused, and the ticket there is stays: the file it was to read was not there', async () => {
  const { agents, file, cleanup } = await rig(1)
  try {
    const put = await run(agents[0]!, ['put', '2026-08-30_a.md'], '\n')
    assert.equal(put.code, 1)
    assert.deepEqual(put.json, { ok: false, reason: 'no-text', file: '2026-08-30_a.md' })
    assert.match((await file('2026-08-30_a.md'))!, /The first\./)
  } finally {
    await cleanup()
  }
})

test('outside a repository is a refusal', async () => {
  const outside = await run(tmpdir(), ['list'])
  assert.equal(outside.code, 1)
  assert.deepEqual(outside.json, { ok: false, reason: 'not-a-repo' })
})

test('release --force lifts anyone\'s claim, needs no identity, and still refuses a ticket nobody holds', async () => {
  const { agents, file, cleanup } = await rig(2)
  const [a, b] = agents
  try {
    assert.equal((await run(a!, ['claim', '2026-08-30_a.md'])).code, 0)
    // b is not the holder: refused without the flag, done with it.
    assert.equal((await run(b!, ['release', '2026-08-30_a.md'])).json.reason, 'not-holder')
    const forced = await run(b!, ['release', '2026-08-30_a.md', '--force'])
    assert.equal(forced.code, 0)
    assert.deepEqual(forced.json, { ok: true, file: 'tickets/2026-08-30_a.md' })
    assert.equal(await file('2026-08-30_a.lock.md'), undefined)
    assert.deepEqual((await run(b!, ['release', '2026-08-30_a.md', '--force'])).json, { ok: false, reason: 'no-lock', file: '2026-08-30_a.md' })
    // A detached HEAD has no identity to release as, but can still force.
    await git(['checkout', '--detach'], b!)
    assert.equal((await run(b!, ['claim', '2026-08-30_a.md'])).json.reason, 'no-identity')
    assert.equal((await run(a!, ['claim', '2026-08-30_a.md'])).code, 0)
    assert.equal((await run(b!, ['release', '2026-08-30_a.md', '--force'])).code, 0)
  } finally {
    await cleanup()
  }
})
