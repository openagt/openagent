import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { dataScopeAt, dataDir, writeData, writeFileWhole } from '@openagt/local-data'
import { runCli } from './cli.js'
import { QUEUE_FILE } from '../names.js'
import { addTextArgs, doneArgs } from './module.js'

const git = nodeGitRunner()
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const

/** A project whose data holds `queue` when given, plus N worktrees of it acting as agents. */
async function rig(agentCount: number, queue?: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'queue-cli-')))
  await git(['init', '-q', '-b', 'main'], root)
  await git(['config', 'user.email', 's@s'], root)
  await git(['config', 'user.name', 's'], root)
  await writeFile(join(root, 'README.md'), '# t\n')
  await git(['add', '-A'], root)
  await git(['commit', '-q', '-m', 'init'], root)
  if (queue !== undefined) await writeData(await dataScopeAt(root), dir => writeFileWhole(join(dir, QUEUE_FILE), queue))
  const agents: string[] = []
  for (let i = 0; i < agentCount; i++) {
    const agent = join(root, '.branches', `agent-a${i}`)
    await git(['worktree', 'add', '-q', agent, '-b', `agent-a${i}`], root)
    agents.push(agent)
  }
  const file = async () => readFile(join(await dataDir(await dataScopeAt(root)), QUEUE_FILE), 'utf8')
  return { root, agents, file, cleanup: () => rm(root, RETRIED_RM) }
}

/** Run one command, capturing the contract: parsed stdout, stderr lines, exit code. */
async function run(cwd: string, argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, { cwd, stdout: line => out.push(line), stderr: line => err.push(line) })
  return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
}

test('the page\'s own command lines: a task that opens with a dash is added and removed after `--`, where it is the task and no flag', async () => {
  const { agents, cleanup } = await rig(1, '## Priority 5\n\n- Tidy the loader\n')
  const [a] = agents
  try {
    // Without `--` the command reads the text as a flag, and says so.
    assert.equal((await run(a!, ['add', '--force the cache', '--priority', '5'])).code, 2)
    assert.deepEqual((await run(a!, addTextArgs('--force the cache', 5))).json, { ok: true, entry: '--force the cache', priority: 5 })
    assert.deepEqual((await run(a!, [])).json, ['Tidy the loader', '--force the cache'])
    assert.deepEqual((await run(a!, doneArgs('--force the cache'))).json, { ok: true, entry: '--force the cache' })
    assert.deepEqual((await run(a!, [])).json, ['Tidy the loader'])
  } finally {
    await cleanup()
  }
})

test('an entry of several lines is kept whole, on one: a line of its own would be in no entry', async () => {
  const { agents, file, cleanup } = await rig(1)
  const task = 'Fix the login:\n  - the cookie\r\n\n  - the redirect\n'
  try {
    assert.deepEqual((await run(agents[0]!, ['add', task])).json, { ok: true, entry: 'Fix the login: - the cookie - the redirect' })
    assert.equal(await file(), '- Fix the login: - the cookie - the redirect\n')
    assert.equal((await run(agents[0]!, ['done', task])).code, 0, 'the same words take it off')
    assert.deepEqual((await run(agents[0]!, [])).json, [])
  } finally {
    await cleanup()
  }
})

test('the bare command reads the queue from any checkout; add places an entry by priority; done deletes the line', async () => {
  const { root, agents, file, cleanup } = await rig(2, '## Priority 5\n\n- [Do B](tickets/2026-08-29_b.md)\n')
  const [a, b] = agents
  try {
    const listed = await run(a!, [])
    assert.equal(listed.code, 0)
    assert.deepEqual(listed.json, ['[Do B](tickets/2026-08-29_b.md)'])
    const added = await run(a!, ['add', 'Tidy the loader', '--priority', '3'])
    assert.deepEqual(added.json, { ok: true, entry: 'Tidy the loader', priority: 3 })
    assert.deepEqual((await run(a!, ['add', '[Do A](tickets/2026-08-30_a.md)', '--priority', '8'])).json, { ok: true, entry: '[Do A](tickets/2026-08-30_a.md)', priority: 8 })
    const plain = await run(a!, ['add', 'Last, unranked'])
    assert.deepEqual(plain.json, { ok: true, entry: 'Last, unranked' })
    assert.equal(await file(), '## Priority 8\n\n- [Do A](tickets/2026-08-30_a.md)\n\n## Priority 5\n\n- [Do B](tickets/2026-08-29_b.md)\n\n## Priority 3\n\n- Tidy the loader\n- Last, unranked\n')
    assert.equal((await git(['status', '--porcelain'], a!)).trim(), '', 'nothing lands in the agent\'s checkout')
    assert.deepEqual((await git(['for-each-ref', '--format=%(refname:short)'], root)).trim().split('\n'), ['agent-a0', 'agent-a1', 'main'], 'nor on a branch')
    // Another agent reads every write.
    assert.deepEqual((await run(b!, [])).json, ['[Do A](tickets/2026-08-30_a.md)', '[Do B](tickets/2026-08-29_b.md)', 'Tidy the loader', 'Last, unranked'])
    const done = await run(b!, ['done', '[Do B](tickets/2026-08-29_b.md)'])
    assert.deepEqual(done.json, { ok: true, entry: '[Do B](tickets/2026-08-29_b.md)' })
    const md = await file()
    assert.ok(!md.includes('Do B'))
    assert.ok(!md.includes('[x]'), 'deleted, not checked off')
    const gone = await run(a!, ['done', 'never there'])
    assert.equal(gone.code, 1)
    assert.deepEqual(gone.json, { ok: false, reason: 'no-entry', entry: 'never there' })
    assert.match(gone.stderr, /no open queue entry reads "never there"/)
  } finally {
    await cleanup()
  }
})

test('add creates the queue file when the project has none', async () => {
  const { agents, file, cleanup } = await rig(1)
  const [a] = agents
  try {
    assert.deepEqual((await run(a!, [])).json, [])
    assert.equal((await run(a!, ['add', 'first ever', '--priority', '5'])).code, 0)
    assert.equal(await file(), '## Priority 5\n\n- first ever\n')
    assert.deepEqual((await run(a!, [])).json, ['first ever'])
  } finally {
    await cleanup()
  }
})

test('usage: an unknown command, a wrong argument count, an empty entry and a priority off the scale', async () => {
  const { agents, cleanup } = await rig(1, '- one\n')
  const [a] = agents
  try {
    const unknown = await run(a!, ['dance'])
    assert.equal(unknown.code, 2)
    assert.equal(unknown.json, undefined)
    assert.equal(unknown.stderr, 'unknown command: dance\nRun `queue --help` for usage.')
    assert.equal((await run(a!, ['extra'])).code, 2)
    assert.equal((await run(a!, ['add'])).code, 2)
    assert.equal((await run(a!, ['add', '   '])).code, 2)
    assert.equal((await run(a!, ['add', 'x', '--priority', '11'])).code, 2)
    assert.equal((await run(a!, ['add', 'x', '--priority', 'high'])).code, 2)
    assert.equal((await run(a!, ['done'])).code, 2)
    assert.equal((await run(a!, ['done', 'one', 'two'])).code, 2)
    // Nothing was written by any of them.
    assert.deepEqual((await run(a!, [])).json, ['one'])
  } finally {
    await cleanup()
  }
})

test('outside a repository is a refusal', async () => {
  const outside = await run(tmpdir(), [])
  assert.equal(outside.code, 1)
  assert.deepEqual(outside.json, { ok: false, reason: 'not-a-repo' })
})
