import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileSessionLog, diaryLine } from './session-log.js'
import type { DriverEvent, GivenItem } from './agent.js'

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
    // A subagent's message meanwhile is none of it.
    await log.record({ type: 'text', text: 'Counted 12 files.', subagent: 'toolu_1' })
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'r1.live'), 'utf8')), { text: 'Rivers carve valleys.' })
    await log.record({ type: 'text', text: 'Rivers carve valleys.' })
    assert.equal(existsSync(join(dir, 'r1.live')), false)
    assert.deepEqual(await kinds(log), ['said', 'said'])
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

test("an agent's `git clean -fdx`, which takes the log with all git does not track, loses no line: the log is back, hidden from git as before, with the next one", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-cleaned-'))
  try {
    const own = join(dir, '.openagent')
    await mkdir(own)
    await writeFile(join(own, '.gitignore'), '*\n')
    const log = new FileSessionLog(own, { id: 'r1' })
    await log.open()
    await log.record({ type: 'start', prompt: 'Build it' })
    // A command of the agent's writes a line of its own there too.
    await appendFile(log.diaryPath, '{"kind":"screen"}\n')
    for (const text of ['Cleaned.', 'Built.']) {
      await rm(own, { recursive: true })
      await log.record({ type: 'text', text })
    }
    await rm(own, { recursive: true })
    await log.end('done')
    assert.deepEqual(await kinds(log), ['start', 'screen', 'said', 'said', 'ended'])
    assert.equal(await readFile(join(own, '.gitignore'), 'utf8'), '*\n')
    assert.equal((JSON.parse(await readFile(log.cardPath, 'utf8')) as { status: string }).status, 'done')
    await log.reopen()
    await log.record({ type: 'text', text: 'More.' })
    assert.equal((await kinds(log)).length, 6)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a session that ends mid-message leaves no live file', async () => {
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

test('the session can be named once: the name on the card and a line in the diary, and a second name is ignored', async () => {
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

test('the card says when the agent was last prompted: at each prompt, and at a message that reached it while it worked; nothing else moves it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-prompted-'))
  try {
    let hour = 0
    const log = new FileSessionLog(dir, { id: 'r1' }, false, () => `2026-07-19T0${hour}:00:00.000Z`)
    await log.open()
    const promptedAt = async () => JSON.parse(await readFile(join(dir, 'r1.json'), 'utf8')).promptedAt
    assert.equal(await promptedAt(), undefined)
    const after = async (event: DriverEvent) => {
      hour++
      await log.record(event)
      return promptedAt()
    }
    assert.equal(await after({ type: 'start', prompt: 'Make the page' }), '2026-07-19T01:00:00.000Z')
    assert.equal(await after({ type: 'text', text: 'On it.' }), '2026-07-19T01:00:00.000Z')
    assert.equal(await after({ type: 'steered', text: 'In blue' }), '2026-07-19T03:00:00.000Z')
    assert.equal(await after({ type: 'result', text: 'Done.' }), '2026-07-19T03:00:00.000Z')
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

test('the card says since when the agent waits, idle, on commands in the background: from the first set said, until it wakes, the session ends or it waits on its subagents alone', async () => {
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

test("a server's text that comes late in a turn is kept once, and no change on a later turn, whose process has it late again; nor is a file's text, or a skill's description or SKILL.md, that could not be read", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-late-'))
  try {
    const skill = { name: 'deploy', text: 'Deploy the shop.', items: [{ name: 'SKILL.md', kept: 'a.md' }] }
    const file = { name: 'AGENTS.md', text: 'Be brief.' }
    const said = (servers: GivenItem[], skills: GivenItem[] = [skill], files: GivenItem[] = [file]): DriverEvent => ({ type: 'loaded', given: [{ label: 'Files', items: files }, { label: 'MCP servers', items: servers }, { label: 'Skills', items: skills }] })
    const log = new FileSessionLog(dir, { id: 'r1' })
    await log.open()
    const loaded = async () => {
      await log.settled()
      return (await readFile(log.diaryPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(line => line.kind === 'loaded')
    }
    for (let turn = 0; turn < 3; turn++) {
      await log.record(said([{ name: 'docs' }], ...(turn === 0 ? [] : [[{ name: 'deploy' }], [{ name: 'AGENTS.md' }]])))
      await log.record(said([{ name: 'docs', text: 'Search first.' }]))
    }
    assert.deepEqual((await loaded()).map(line => line.given[1].items[0].text), [undefined, 'Search first.'])
    // Another text is a change, and so is a server that gives the agent nothing any more: it keeps no text.
    await log.record(said([{ name: 'docs', text: 'Search twice.' }]))
    await log.record(said([{ name: 'docs', note: 'not connected' }]))
    assert.deepEqual((await loaded()).slice(2).map(line => line.given[1].items), [[{ name: 'docs', text: 'Search twice.' }], [{ name: 'docs', note: 'not connected' }]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what an agent loaded, as a log wrote it before it had one shape, reads as nothing, and a later leg says it anew', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-loaded-old-'))
  try {
    const first = new FileSessionLog(dir, { id: 'r1' })
    await first.open()
    await first.settled()
    const old = { kind: 'loaded', files: [{ path: 'AGENTS.md' }], servers: [], skills: [], at: '2026-12-01T00:00:00.000Z' }
    await appendFile(first.diaryPath, JSON.stringify(old) + '\n')
    const second = new FileSessionLog(dir, first.card, true)
    await second.open()
    await second.record({ type: 'loaded', given: [{ label: 'Files', items: [{ name: 'AGENTS.md' }] }] })
    await second.settled()
    assert.deepEqual(await kinds(second), ['loaded', 'loaded'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what the agent loaded is a line of the diary once, and again only when it changed, though each process says it, a later leg of the session too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-loaded-'))
  try {
    const files = { label: 'Files', items: [{ name: 'AGENTS.md' }] }
    const skills = { label: 'Skills', items: [{ name: 'deploy', text: 'Deploy the shop.' }] }
    const loaded = { type: 'loaded' as const, given: [files, skills], system: 'Be brief.' }
    const more = { ...loaded, given: [{ ...files, items: [...files.items, { name: 'web/AGENTS.md', note: 'agent reads it only if working inside `web/`' }] }, skills] }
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
    await second.record(more)
    await second.settled()
    assert.deepEqual(await kinds(second), ['start', 'loaded', 'start', 'start', 'loaded'])
    const line = JSON.parse((await readFile(second.diaryPath, 'utf8')).trim().split('\n').at(-1)!) as { kind: string } & Record<string, unknown>
    const { type: kind, ...said } = more
    assert.match(String(line['at']), /^\d{4}-/)
    assert.deepEqual(line, { kind, ...said, at: line['at'] })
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

test("a session's cost said as its whole so far, as Claude Code says it on a resumed session, is counted once: each turn by what it grew by, across the session's legs too", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-log-cost-'))
  try {
    const usage = (costUsd: number) => ({ costUsd, costSoFar: true as const, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 })
    // The vike session of 12-03: three turns of one Claude session, said 15.67, 32.47, 50.22.
    const first = new FileSessionLog(dir, { id: 'r1' })
    await first.open()
    await first.record({ type: 'result', text: 'one', agentProviderSessionId: 's1', usage: usage(15.67) })
    await first.record({ type: 'result', text: 'two', agentProviderSessionId: 's1', usage: usage(32.47) })
    await first.settled()
    // The next leg goes on from the card as the record kept it.
    const second = new FileSessionLog(dir, first.card, true)
    await second.open()
    await second.record({ type: 'result', text: 'three', agentProviderSessionId: 's1', usage: usage(50.22) })
    await second.settled()
    assert.equal(Math.round(second.card.cost! * 100) / 100, 50.22)
    const costs = (await readFile(second.diaryPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(line => line.kind === 'cost').map(line => Math.round(line.usd * 100) / 100)
    assert.deepEqual(costs, [15.67, 16.8, 17.75])
    // A conversation counted afresh (a new session, or a total lower than the last): its total is its own.
    await second.record({ type: 'result', text: 'afresh', agentProviderSessionId: 's2', usage: usage(3) })
    await second.settled()
    assert.equal(Math.round(second.card.cost! * 100) / 100, 53.22)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
