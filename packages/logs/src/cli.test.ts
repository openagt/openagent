import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/hooks'
import { personalFolder, projectDataDir, writeFileWhole, SESSIONS_DIR } from '@openagt/store-filesystem'
import { rpcKind } from '@openagt/hooks/rpc'
import { rpcHost } from '@openagt/hooks/testing'
import { runCli, DEFAULT_LIMIT } from './cli.js'
import { COPIES_DIR, RUNS_DIR } from '@openagt/agent-driver'
import { people as peopleRead, runs as runsRead } from './server.js'

const git = nodeGitRunner()
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const

const R1 = '2026-07-04T00-00-00-000Z'
const R2 = '2026-07-05T00-00-00-000Z'
const R3 = '2026-07-06T00-00-00-000Z'
const card = (id: string, over: Record<string, unknown> = {}) => ({ id, startedAt: id.replace(/-(\d\d)-(\d\d)-(\d\d\d)Z$/, ':$1:$2.$3Z'), status: 'done', ...over })

/** The runs of the project: two people, three runs, one diary with the writer's lines among the agent's. */
const RUNS: Record<string, string> = {
  [`a@a/${R1}.json`]: JSON.stringify(card(R1, { intent: 'first try', branch: 'agent-r1', status: 'failed', caller: { pid: 1, host: 'laptop' } })),
  [`a@a/${R1}.jsonl`]: [
    '{"kind":"session","driver":"claude-code"}',
    '{"kind":"said","text":"Reading the ticket."}',
    '{"kind":"action","label":"Bash"}',
    '{"kind":"result","text":"Could not finish."}',
    '{"kind":"cost","usd":0.5,"inputTokens":9}',
    '{"kind":"ended","status":"failed","detail":"API 500"}',
    '',
  ].join('\n'),
  [`b@b/${R2}.json`]: JSON.stringify(card(R2, { intent: 'second try', branch: 'agent-r2', pr: { number: 3, url: 'https://x/pull/3' }, cost: 1.25 })),
  [`b@b/${R2}.jsonl`]: '{"kind":"ended","status":"done"}\n',
  [`b@b/${R3}.json`]: JSON.stringify(card(R3, { intent: 'unrelated', branch: 'agent-r3' })),
  'b@b/notes.md': 'not a run\n',
}

/** A project whose data holds `runs`, plus N worktrees of it acting as agents. */
async function rig(agentCount: number, runs: Record<string, string> = RUNS) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'logs-cli-')))
  await git(['init', '-q', '-b', 'main'], root)
  await git(['config', 'user.email', 's@s'], root)
  await git(['config', 'user.name', 's'], root)
  await writeFile(join(root, 'README.md'), '# t\n')
  await git(['add', '-A'], root)
  await git(['commit', '-q', '-m', 'init'], root)
  const dir = await projectDataDir(root)
  for (const [rel, content] of Object.entries(runs)) await writeFileWhole(join(dir, RUNS_DIR, rel), content)
  const agents: string[] = []
  for (let i = 0; i < agentCount; i++) {
    const agent = join(root, '.branches', `agent-a${i}`)
    await git(['worktree', 'add', '-q', agent, '-b', `agent-a${i}`], root)
    agents.push(agent)
  }
  return { root, agents, cleanup: () => rm(root, RETRIED_RM) }
}

/** Run one command, capturing the contract: parsed stdout, stderr lines, exit code. */
async function run(cwd: string, argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, { cwd, stdout: line => out.push(line), stderr: line => err.push(line) })
  return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
}

test('the bare command lists every person\'s runs, newest first, the package\'s fields only; --branch and --limit narrow it', async () => {
  const { agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    const all = await run(a!, [])
    assert.equal(all.code, 0)
    assert.deepEqual(
      all.json.map((c: { id: string }) => c.id),
      [R3, R2, R1],
    )
    assert.deepEqual(all.json[2], { ...card(R1), intent: 'first try', branch: 'agent-r1', status: 'failed', person: 'a@a' }, 'caller is the writer\'s, not printed; the person the run is kept under is')
    assert.deepEqual((await run(a!, ['--branch', 'agent-r3'])).json.map((c: { id: string }) => c.id), [R3])
    assert.deepEqual((await run(a!, ['--limit', '1'])).json.map((c: { id: string }) => c.id), [R3])
    assert.deepEqual((await run(a!, ['--branch', 'agent-r1', '--limit', '1'])).json.map((c: { id: string }) => c.id), [R1], 'the cap counts matches')
    assert.equal((await git(['status', '--porcelain'], a!)).trim(), '')
  } finally {
    await cleanup()
  }
})

test('a session with no project that had a copy of the repo is listed among its runs, by when it started, marked noProject; show reads it; --branch leaves it out', async () => {
  const R0 = '2026-07-05T12-00-00-000Z'
  const { agents, cleanup } = await rig(1, {
    ...RUNS,
    [`../${COPIES_DIR}/c@c/${R0}.json`]: JSON.stringify(card(R0, { intent: 'with copies', caller: { runner: { repos: [{ name: 'shop', from: '/work/shop' }, { name: 'site', from: '/work/site' }] } } })),
    [`../${COPIES_DIR}/c@c/${R0}.jsonl`]: '{"kind":"said","text":"Edited the README."}\n',
  })
  try {
    const [a] = agents
    const all = await run(a!, [])
    assert.deepEqual(all.json.map((c: { id: string }) => c.id), [R3, R0, R2, R1], 'by when each started')
    assert.deepEqual(all.json[1], { ...card(R0), intent: 'with copies', person: 'c@c', noProject: true })
    assert.deepEqual((await run(a!, ['show', R0])).json, { ...card(R0), intent: 'with copies', noProject: true, diary: [{ kind: 'said', text: 'Edited the README.' }] })
    assert.deepEqual((await run(a!, ['--branch', 'agent-r3'])).json.map((c: { id: string }) => c.id), [R3])
    // The page's read has it too, with the repos it had copies of, by name.
    const shown = await runsRead(rpcHost({ root: agents[0]! }), { limit: 5 })
    assert.deepEqual(shown.find(run => run.id === R0), { ...card(R0), intent: 'with copies', person: 'c@c', noProject: true, copies: ['shop', 'site'] })
  } finally {
    await cleanup()
  }
})

test("another project's run that had a copy of the repo is that project's: neither listed here nor shown", async () => {
  const R0 = '2026-07-05T12-00-00-000Z'
  const { agents, cleanup } = await rig(1, {
    ...RUNS,
    [`../${COPIES_DIR}/c@c/${R0}.json`]: JSON.stringify(card(R0, { intent: 'in the app', projectDir: '/work/app', caller: { copyPrs: [{ repo: 'lib', number: 59, url: 'https://github.com/me/lib/pull/59' }] } })),
    [`../${COPIES_DIR}/c@c/${R0}.jsonl`]: '{"kind":"said","text":"Opened the pull request."}\n',
  })
  try {
    const [a] = agents
    assert.deepEqual((await run(a!, [])).json.map((c: { id: string }) => c.id), [R3, R2, R1])
    assert.equal((await run(a!, ['show', R0])).code, 1)
    assert.equal((await runsRead(rpcHost({ root: agents[0]! }), { limit: 5 })).some(run => run.id === R0), false)
  } finally {
    await cleanup()
  }
})

test('the bare command caps at the default limit', async () => {
  const many: Record<string, string> = {}
  for (let i = 0; i < DEFAULT_LIMIT + 5; i++) {
    const id = `2026-01-01T00-00-${String(i).padStart(2, '0')}-000Z`
    many[`p@p/${id}.json`] = JSON.stringify(card(id))
  }
  const { agents, cleanup } = await rig(1, many)
  try {
    assert.equal((await run(agents[0]!, [])).json.length, DEFAULT_LIMIT)
    assert.equal((await run(agents[0]!, ['--limit', '100'])).json.length, DEFAULT_LIMIT + 5)
  } finally {
    await cleanup()
  }
})

test('show prints the card with the agent\'s lines of the diary, never the writer\'s; an unknown run is refused', async () => {
  const { agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    const shown = await run(a!, ['show', R1])
    assert.equal(shown.code, 0)
    assert.deepEqual(shown.json, {
      ...card(R1),
      intent: 'first try',
      branch: 'agent-r1',
      status: 'failed',
      diary: [
        { kind: 'said', text: 'Reading the ticket.' },
        { kind: 'result', text: 'Could not finish.' },
        { kind: 'cost', usd: 0.5, inputTokens: 9 },
        { kind: 'ended', status: 'failed', detail: 'API 500' },
      ],
    })
    assert.deepEqual((await run(a!, ['show', R3])).json.diary, [], 'no diary file: no lines')
    const missing = await run(a!, ['show', '2026-01-01T00-00-00-000Z'])
    assert.equal(missing.code, 1)
    assert.deepEqual(missing.json, { ok: false, reason: 'no-run', id: '2026-01-01T00-00-00-000Z' })
    assert.match(missing.stderr, /no run is named/)
  } finally {
    await cleanup()
  }
})

test('usage: an unknown command, a stray argument, a bad limit and an unsafe id', async () => {
  const { agents, cleanup } = await rig(1, {})
  const [a] = agents
  try {
    const unknown = await run(a!, ['dance'])
    assert.equal(unknown.code, 2)
    assert.equal(unknown.json, undefined)
    assert.equal(unknown.stderr, 'unknown command: dance\nRun `logs --help` for usage.')
    assert.equal((await run(a!, ['--limit', '0'])).code, 2)
    assert.equal((await run(a!, ['--limit', 'many'])).code, 2)
    assert.equal((await run(a!, ['--nope'])).code, 2)
    assert.equal((await run(a!, ['show'])).code, 2)
    assert.equal((await run(a!, ['show', 'a', 'b'])).code, 2)
    assert.equal((await run(a!, ['show', '../escape'])).code, 2)
    assert.deepEqual((await run(a!, [])).json, [], 'no runs yet reads as none')
  } finally {
    await cleanup()
  }
})

test('outside a repository is a refusal', async () => {
  const outside = await run(tmpdir(), [])
  assert.equal(outside.code, 1)
  assert.deepEqual(outside.json, { ok: false, reason: 'not-a-repo' })
})

test('--full prints caller and every diary line', async () => {
  const { agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    const list = (await run(a!, [])).json
    assert.equal(list[2].caller, undefined, 'caller only with --full')
    const full = (await run(a!, ['--full', '--limit', '5'])).json
    assert.deepEqual(full[2].caller, { pid: 1, host: 'laptop' })
    // Each run with the person it is kept under, whichever way the list is read.
    for (const read of [list, full]) assert.deepEqual(read.map((c: { person: string }) => c.person), ['b@b', 'b@b', 'a@a'])
    const shown = await run(a!, ['show', R1, '--full'])
    assert.equal(shown.code, 0)
    assert.deepEqual(shown.json.caller, { pid: 1, host: 'laptop' })
    assert.deepEqual(shown.json.diary.map((l: { kind: string }) => l.kind), ['session', 'said', 'action', 'result', 'cost', 'ended'], 'every line, the writer\'s too')
  } finally {
    await cleanup()
  }
})

test('delete removes a run; patch sets the branch and the pull request, or that the work landed; an unknown run is refused', async () => {
  const { agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    const patched = await run(a!, ['patch', R1, '--branch', 'agent-r1-fix', '--pr', '9', '--pr-url', 'https://x/pull/9'])
    assert.equal(patched.code, 0)
    assert.deepEqual(patched.json, { ok: true, id: R1 })
    const card1 = (await run(a!, ['show', R1])).json
    assert.equal(card1.branch, 'agent-r1-fix')
    assert.deepEqual(card1.pr, { number: 9, url: 'https://x/pull/9' })
    // Landed: the branch is gone from the card, and the two commits are kept under the writer's key.
    const C = 'c'.repeat(40)
    const B = 'b'.repeat(40)
    assert.equal((await run(a!, ['patch', R1, '--landed', C, '--from', B])).code, 0)
    const landed = (await run(a!, ['show', R1, '--full'])).json
    assert.equal('branch' in landed, false)
    assert.equal(landed.caller.landed, C)
    assert.equal(landed.caller.baseCommit, B)
    assert.deepEqual(landed.pr, { number: 9, url: 'https://x/pull/9' }, 'the rest of the card stays')
    assert.equal((await run(a!, ['patch', R1, '--landed', C])).code, 2, 'landed needs where the work began')
    assert.equal((await run(a!, ['patch', R1, '--landed', 'abc', '--from', B])).code, 2, 'a full commit id')
    assert.equal((await run(a!, ['patch', R1, '--landed', C, '--from', B, '--branch', 'x'])).code, 2)
    const deleted = await run(a!, ['delete', R2])
    assert.equal(deleted.code, 0)
    assert.deepEqual((await run(a!, [])).json.map((c: { id: string }) => c.id), [R3, R1])
    const missing = await run(a!, ['delete', R2])
    assert.equal(missing.code, 1)
    assert.deepEqual(missing.json, { ok: false, reason: 'no-run', id: R2 })
    assert.equal((await run(a!, ['patch', R2, '--branch', 'x'])).code, 1)
    // A malformed command line is a usage error.
    assert.equal((await run(a!, ['patch', R1])).code, 2, 'nothing to set')
    assert.equal((await run(a!, ['patch', R1, '--pr', '9'])).code, 2, 'a pull request needs its url')
    assert.equal((await run(a!, ['patch', R1, '--pr', 'nine', '--pr-url', 'u'])).code, 2)
    assert.equal((await run(a!, ['delete'])).code, 2)
    assert.equal((await run(a!, ['delete', '../x'])).code, 2)
  } finally {
    await cleanup()
  }
})

test('people and skills read the runs of the last days; --days is a whole number above 0', async () => {
  // A run started with a skill's command, whose agent loaded another skill.
  const R5 = '2026-07-08T00-00-00-000Z'
  const runs = { ...RUNS, [`a@a/${R5}.json`]: JSON.stringify(card(R5, { intent: '/work-queue now', cost: 0.5 })), [`a@a/${R5}.jsonl`]: '{"kind":"action","label":"Skill","detail":"tickets","at":"2026-07-08T00:01:00.000Z"}\n' }
  const { agents, cleanup } = await rig(1, runs)
  const [a] = agents
  try {
    const people = await run(a!, ['people', '--days', '3650'])
    assert.equal(people.code, 0)
    // The people who started runs, and the one who committed to the main branch.
    assert.deepEqual(
      people.json.map((p: { person: string; runs: number; commits: number; cost: number }) => [p.person, p.runs, p.commits, p.cost]),
      [
        ['a@a', 2, 0, 0.5],
        ['b@b', 2, 0, 1.25],
        ['s@s', 0, 1, 0],
      ],
    )
    const skills = await run(a!, ['skills', '--days', '3650'])
    assert.equal(skills.code, 0)
    assert.deepEqual(skills.json, [
      { skill: 'tickets', uses: 1, runs: 1, lastAt: '2026-07-08T00:01:00.000Z' },
      { skill: 'work-queue', uses: 1, runs: 1, lastAt: '2026-07-08T00:00:00.000Z' },
    ])
    for (const days of ['0', 'many']) {
      assert.equal((await run(a!, ['people', '--days', days])).code, 2, days)
      assert.equal((await run(a!, ['skills', '--days', days])).code, 2, days)
    }
  } finally {
    await cleanup()
  }
})

test("the server part, what the package's pages read, answers what the command prints: the newest runs, and who works here", async () => {
  const { agents, cleanup } = await rig(1)
  const [a] = agents
  try {
    assert.equal(rpcKind(runsRead), 'read')
    assert.equal(rpcKind(peopleRead), 'read')
    const host = rpcHost({ root: a! })
    assert.deepEqual(await runsRead(host, { limit: 2 }), (await run(a!, ['--limit', '2'])).json)
    assert.deepEqual(await peopleRead(host, { days: 3650 }), (await run(a!, ['people', '--days', '3650'])).json)
    for (const limit of [0, 1.5, '2']) await assert.rejects(runsRead(host, { limit } as { limit: number }), /limit is a whole number above 0/)
    await assert.rejects(peopleRead(host, { days: -1 }), /days is a whole number above 0/)
  } finally {
    await cleanup()
  }
})

test('in the sessions home and in a session folder, the commands read the sessions with no project', async () => {
  const home = sessionsHome()
  const records = join(personalFolder(), SESSIONS_DIR, RUNS_DIR, 'a@a')
  await mkdir(join(home, R1), { recursive: true })
  await mkdir(records, { recursive: true })
  await writeFile(join(records, `${R1}.json`), JSON.stringify(card(R1, { intent: 'read the news' })))
  await writeFile(join(records, `${R1}.jsonl`), '{"kind":"said","text":"Reading."}\n')
  try {
    for (const cwd of [home, join(home, R1)]) {
      const out: string[] = []
      assert.equal(await runCli([], { cwd, stdout: line => out.push(line), stderr: () => {} }, git), 0)
      assert.deepEqual(JSON.parse(out[0]!).map((run: { id: string; intent: string }) => [run.id, run.intent]), [[R1, 'read the news']])
      const shown: string[] = []
      assert.equal(await runCli(['show', R1], { cwd, stdout: line => shown.push(line), stderr: () => {} }, git), 0)
      assert.equal(JSON.parse(shown[0]!).intent, 'read the news')
    }
  } finally {
    await rm(home, RETRIED_RM)
    await rm(join(personalFolder(), SESSIONS_DIR), RETRIED_RM)
  }
})
