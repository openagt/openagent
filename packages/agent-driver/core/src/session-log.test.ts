import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileSessionLog, diaryLine } from './session-log.js'
import { fromDiaryLine } from './reads/run-events.js'
import { readSkillFile, skillFilesDir } from './skill-files.js'
import type { DriverEvent } from '@openagt/hooks'
import type { AnyDiaryLine } from './record.js'

const kinds = async (log: FileSessionLog): Promise<string[]> =>
  (await readFile(log.diaryPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line).kind)

test('the message being written goes in the live file, never the diary, and goes once the message is whole', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-live-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    void log.record({ type: 'partial', text: 'Rivers car' })
    void log.record({ type: 'partial', text: 'Rivers carve' })
    await log.record({ type: 'partial', text: 'Rivers carve valleys.' })
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'r1.live'), 'utf8')), { text: 'Rivers carve valleys.' })
    assert.deepEqual(await kinds(log), [])
    await log.record({ type: 'text', text: 'Rivers carve valleys.' })
    assert.equal(existsSync(join(dir, 'r1.live')), false)
    assert.deepEqual(await kinds(log), ['said'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the thought being written goes in the live file, marked a thought, and goes before the whole thought is in the diary', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-live-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    await log.record({ type: 'thinking' })
    await log.record({ type: 'partial', text: 'I am checking the tools.', thought: true })
    assert.deepEqual(JSON.parse(await readFile(log.livePath, 'utf8')), { text: 'I am checking the tools.', thought: true })
    assert.deepEqual(await kinds(log), ['thinking'])
    // A write of the pieces still queued is dropped, and the file is gone by the time the diary has the thought.
    void log.record({ type: 'partial', text: 'I am checking the tools. Then the docs.', thought: true })
    const recorded = log.record({ type: 'thought', text: 'I am checking the tools. Then the docs.' })
    await recorded
    assert.equal(existsSync(log.livePath), false)
    assert.deepEqual(await kinds(log), ['thinking', 'thought'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a run that ends mid-message leaves no live file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-live-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    await log.record({ type: 'partial', text: 'Half a' })
    assert.equal(existsSync(log.livePath), true)
    await log.end('stopped')
    assert.equal(existsSync(log.livePath), false)
    assert.deepEqual(await kinds(log), ['ended'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what a subagent said stays its own in the diary: it is no part of the agent\'s reply', () => {
  assert.deepEqual(diaryLine({ type: 'text', text: 'README summary', subagent: 'toolu_1' }), { kind: 'said', text: 'README summary', subagent: 'toolu_1' })
  assert.deepEqual(diaryLine({ type: 'text', text: 'Both are running' }), { kind: 'said', text: 'Both are running' })
})

test('a subagent of the agent\'s own is a diary line of its own kind, with every field its driver filled', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-subagent-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' }, false, () => '2026-10-16T10:00:00.000Z')
    await log.open()
    await log.record({ type: 'subagent', id: 'toolu_1', status: 'working', name: 'Map the serving', role: 'Explore', model: 'sonnet', prompt: 'Read how the pages are served.' })
    // The row ends under the same id; a field the CLI never said is absent on the line too.
    await log.record({ type: 'subagent', id: 'toolu_1', status: 'ended', name: 'Map the serving', role: 'Explore' })
    const lines = (await readFile(log.diaryPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(lines, [
      { kind: 'subagent', id: 'toolu_1', status: 'working', name: 'Map the serving', role: 'Explore', model: 'sonnet', prompt: 'Read how the pages are served.', at: '2026-10-16T10:00:00.000Z' },
      { kind: 'subagent', id: 'toolu_1', status: 'ended', name: 'Map the serving', role: 'Explore', at: '2026-10-16T10:00:00.000Z' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a tool call and what it gave back are two diary lines, the second naming the first by its id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-output-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' }, false, () => '2026-10-04T10:00:00.000Z')
    await log.open()
    await log.record({ type: 'action', label: 'Bash', detail: 'pnpm test', id: 't1' })
    await log.record({ type: 'output', id: 't1', text: '1 failed', failed: true, exitCode: 1 })
    const lines = (await readFile(log.diaryPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(lines, [
      { kind: 'action', label: 'Bash', detail: 'pnpm test', id: 't1', at: '2026-10-04T10:00:00.000Z' },
      { kind: 'output', id: 't1', text: '1 failed', failed: true, exitCode: 1, at: '2026-10-04T10:00:00.000Z' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the run can be named once: the name on the card and a line in the diary, and a second name is ignored', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-title-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    await log.title('README.md condensing')
    await log.title('Something else')
    await log.settled()
    assert.equal(log.card.title, 'README.md condensing')
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).title, 'README.md condensing')
    const lines = (await readFile(log.diaryPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    assert.deepEqual(lines.filter(line => line.kind === 'title').map(line => line.text), ['README.md condensing'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the card says how full the conversation is now, the newest reading replacing the one before', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-context-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    const turn = (contextTokens: number) => log.record({ type: 'result', text: 'ok', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, contextTokens, contextWindow: 1_000_000 } })
    await turn(20_000)
    await turn(45_000)
    await log.settled()
    // Not 65_000: the window holds one conversation, and the last turn says how full it is.
    assert.equal(log.card.contextTokens, 45_000)
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).contextTokens, 45_000)
    // And how much it holds, as the agent's CLI said it.
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).contextWindow, 1_000_000)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the card says since when the agent waits, idle, on commands in the background: from the first set said, until it wakes, the run ends or it waits on its subagents alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-background-'))
  try {
    // A minute on at each line written.
    let minute = 0
    const log = new FileSessionLog(dir, { id: 'r1', startedAt: '2026-12-14T17:00:00.000Z' }, false, () => `2026-12-14T18:${String(minute++).padStart(2, '0')}:00.000Z`)
    await log.open()
    const onCard = async () => JSON.parse(await readFile(log.cardPath, 'utf8')).backgroundSince
    const watch = { id: 'b1', since: '2026-12-14T17:59:00.000Z', command: 'until gh pr checks 2800; do sleep 30; done' }
    await log.record({ type: 'background', tasks: [watch] })
    // A change of the set is the same wait: since its first.
    await log.record({ type: 'background', tasks: [watch, { id: 'b2', since: '2026-12-14T18:04:00.000Z', command: 'pnpm dev' }] })
    await log.settled()
    assert.equal(await onCard(), '2026-12-14T18:00:00.000Z')
    // Awake again: none.
    await log.record({ type: 'background', tasks: [] })
    await log.settled()
    assert.equal(await onCard(), undefined)
    // Its subagent alone in the background is its work.
    await log.record({ type: 'subagent', id: 'call-1', task: 'a1', status: 'working', name: 'Explore' })
    await log.record({ type: 'background', tasks: [{ id: 'a1', since: '2026-12-14T18:14:00.000Z' }] })
    await log.settled()
    assert.equal(await onCard(), undefined)
    await log.record({ type: 'background', tasks: [watch] })
    await log.settled()
    assert.equal(await onCard(), '2026-12-14T18:05:00.000Z')
    // Ended, it waits on nothing.
    await log.end('done')
    assert.equal(await onCard(), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('while a turn goes on, each reading of how full the conversation is goes on the card at once; the diary has no line of it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-live-context-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    await log.record({ type: 'start', prompt: 'go' })
    await log.record({ type: 'context', tokens: 30_000 })
    await log.settled()
    // No turn has ended: the card already says it, for a page polling it to see the context fill up.
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).contextTokens, 30_000)
    await log.record({ type: 'context', tokens: 120_000 })
    await log.settled()
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).contextTokens, 120_000)
    const lines = (await readFile(log.diaryPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    assert.deepEqual(lines.map(line => line.kind), ['start'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a server's text that comes late in a turn is kept once, and no change on a later turn, whose process has it late again; nor is a file's text or a skill's description that could not be read", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-late-'))
  try {
    const skill = { name: 'deploy', description: 'Deploy the shop.' }
    const file = { path: 'AGENTS.md', text: 'Be brief.' }
    const said = (servers: object[], skills: object[] = [skill], files: object[] = [file]) => ({ type: 'loaded', files, servers, skills }) as Extract<DriverEvent, { type: 'loaded' }>
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    const loaded = async () => {
      await log.settled()
      return (await readFile(log.diaryPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(line => line.kind === 'loaded')
    }
    for (let turn = 0; turn < 3; turn++) {
      await log.record(said([{ name: 'docs' }], ...(turn === 0 ? [] : [[{ name: 'deploy' }], [{ path: 'AGENTS.md' }]])))
      await log.record(said([{ name: 'docs', instructions: 'Search first.' }]))
    }
    assert.deepEqual((await loaded()).map(line => line.servers[0].instructions), [undefined, 'Search first.'])
    // Another text is a change, and so is a server that gives the agent nothing any more: it keeps no text.
    await log.record(said([{ name: 'docs', instructions: 'Search twice.' }]))
    await log.record(said([{ name: 'docs', without: 'login' }]))
    assert.deepEqual((await loaded()).slice(2).map(line => line.servers), [[{ name: 'docs', instructions: 'Search twice.' }], [{ name: 'docs', without: 'login' }]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("what a skill's SKILL.md says is kept on this computer, once for every session, and the diary names it, with none of its text; one that could not be read just then is still named", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-skills-'))
  try {
    const text = '---\nname: deploy\ndescription: Deploy the shop.\n---\n\n# Deploy\n'
    const loaded = (...skills: object[]) => ({ type: 'loaded', files: [], servers: [], skills }) as Extract<DriverEvent, { type: 'loaded' }>
    const lines = async (id: string) => {
      const log = new FileSessionLog(dir, { id })
      await log.open()
      await log.record(loaded({ name: 'deploy', description: 'Deploy the shop.', text }, { name: 'init' }))
      await log.record(loaded({ name: 'deploy' }, { name: 'init' }))
      await log.settled()
      return (await readFile(log.diaryPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(line => line.kind === 'loaded')
    }
    const [line, ...more] = await lines('r1')
    assert.deepEqual(more, [])
    const file = line.skills[0].file
    assert.deepEqual(line.skills, [{ name: 'deploy', description: 'Deploy the shop.', file }, { name: 'init' }])
    assert.equal(await readSkillFile(file), text)
    assert.deepEqual((await lines('r2'))[0].skills, line.skills)
    assert.deepEqual(await readdir(skillFilesDir()), [file])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what the agent loaded is a line of the diary once, and again only when it changed, though each process says it, a later leg of the run too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-loaded-'))
  try {
    const loaded = { type: 'loaded' as const, files: [{ path: 'AGENTS.md' }], servers: [], skills: [{ name: 'deploy', description: 'Deploy the shop.' }], system: 'Be brief.' }
    const first = new FileSessionLog(dir, { id: 'r1' })
    await first.open()
    await first.record({ type: 'start', prompt: 'go' })
    await first.record(loaded)
    await first.record({ type: 'start', prompt: 'more' })
    await first.record(loaded)
    await first.settled()
    const second = new FileSessionLog(dir, first.card, true)
    await second.open()
    await second.record({ type: 'start', prompt: 'again' })
    await second.record(loaded)
    await second.settled()
    assert.deepEqual(await kinds(second), ['start', 'loaded', 'start', 'start'])
    await second.record({ ...loaded, files: [{ path: 'AGENTS.md' }, { path: 'web/AGENTS.md', only: ['web/'] }] })
    await second.settled()
    assert.deepEqual(await kinds(second), ['start', 'loaded', 'start', 'start', 'loaded'])
    const line = JSON.parse((await readFile(second.diaryPath, 'utf8')).trim().split('\n').at(-1)!) as AnyDiaryLine
    assert.match(String(line['at']), /^\d{4}-/)
    assert.deepEqual(fromDiaryLine(line), { kind: 'driver', event: { ...loaded, files: [{ path: 'AGENTS.md' }, { path: 'web/AGENTS.md', only: ['web/'] }] }, at: line['at'] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the account a turn runs on goes on the card, the newest replacing the one before; the diary has no line of it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-account-'))
  try {
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    await log.record({ type: 'account', account: 'Rom' })
    await log.record({ type: 'account', account: 'Dani' })
    await log.settled()
    assert.equal(JSON.parse(await readFile(log.cardPath, 'utf8')).account, 'Dani')
    assert.deepEqual(await kinds(log), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a session's cost said as its whole so far, as Claude Code says it on a resumed session, is counted once: each turn by what it grew by, across the run's legs too", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-cost-'))
  try {
    const usage = (costUsd: number) => ({ costUsd, costSoFar: true as const, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 })
    // The vike session of 12-03: three turns of one Claude session, said 15.67, 32.47, 50.22.
    const first = new FileSessionLog(dir, { id: 'r1' })
    await first.open()
    await first.record({ type: 'result', text: 'one', sessionId: 's1', usage: usage(15.67) })
    await first.record({ type: 'result', text: 'two', sessionId: 's1', usage: usage(32.47) })
    await first.settled()
    // The next leg goes on from the card as the record kept it.
    const second = new FileSessionLog(dir, first.card, true)
    await second.open()
    await second.record({ type: 'result', text: 'three', sessionId: 's1', usage: usage(50.22) })
    await second.settled()
    assert.equal(Math.round(second.card.cost! * 100) / 100, 50.22)
    const costs = (await readFile(second.diaryPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(line => line.kind === 'cost').map(line => Math.round(line.usd * 100) / 100)
    assert.deepEqual(costs, [15.67, 16.8, 17.75])
    // A conversation counted afresh (a new session, or a total lower than the last): its total is its own.
    await second.record({ type: 'result', text: 'afresh', sessionId: 's2', usage: usage(3) })
    await second.settled()
    assert.equal(Math.round(second.card.cost! * 100) / 100, 53.22)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
