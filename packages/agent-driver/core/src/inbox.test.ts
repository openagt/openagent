import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { appendFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeDriver } from './fake.js'
import { appendInbox, finishTurn, steeredMessage, takeInbox } from './inbox.js'
import type { Question, DriverEvent, AgentProviderSession } from './agent.js'

// The transport and the log, through the fake driver: what reaches a running agent, what the
// driver reports when a turn ends on a question, and the two files the session keeps.

/** A message that ends on a question, and the question the caller reads in it: the driver reads none itself. */
const QUESTION = 'Done with the plan. Ship it?'
const SHIP_IT: Question = { title: 'Ship it?', options: [{ id: 'opt:0', label: 'Approve' }, { id: 'opt:1', label: 'Decline', stop: true }], recommended: 'opt:0' }
const questionIn = (text: string): Question | undefined => (text === QUESTION ? SHIP_IT : undefined)

async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'agent-driver-inbox-'))
}

test('the inbox: lines appended are taken once, in order, and a torn line is skipped', async () => {
  const dir = await scratch()
  try {
    const path = join(dir, 'inbox.jsonl')
    assert.deepEqual(await takeInbox(path), [], 'no inbox is no lines')
    await appendInbox(path, { kind: 'message', text: 'first' })
    await appendInbox(path, { kind: 'answer', question: 'Ship it?', answer: 'Approve' })
    // A message may say how far the session takes its work from here on, for the tool that runs it.
    await appendInbox(path, { kind: 'message', text: 'ship it', publish: 'pr' })
    // A task's ■ names the task it stops.
    await appendInbox(path, { kind: 'stop-task', task: 'b6pgvzpj0' })
    await (await import('node:fs/promises')).appendFile(path, '{ torn\n{"kind":"nope"}\n{"kind":"message","text":"x","publish":3}\n{"kind":"stop-task","task":""}\n')
    assert.deepEqual(await takeInbox(path), [
      { kind: 'message', text: 'first' },
      { kind: 'answer', question: 'Ship it?', answer: 'Approve' },
      { kind: 'message', text: 'ship it', publish: 'pr' },
      { kind: 'stop-task', task: 'b6pgvzpj0' },
    ])
    assert.deepEqual(await takeInbox(path), [], 'taken once')
    assert.equal(await stat(path).then(() => true, () => false), false, 'the file is gone until the next line')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a turn ending on a question is reported as one event; the inbox is drained into further turns of the session', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const events: DriverEvent[] = []
    const driver = new FakeDriver({ turns: [{ text: QUESTION }, { text: 'Shipped.' }, { text: 'And tested.' }] })
    const session = await driver.start({ cwd: dir, onEvent: e => events.push(e) })
    // Two lines wait before the turn ends: the answer, then a message.
    await appendInbox(inbox, { kind: 'answer', question: 'Ship it?', answer: 'Approve' })
    await appendInbox(inbox, { kind: 'message', text: 'Also add a test.' })
    const turn = await session.prompt('/work-queue', { inbox, questionIn })
    assert.equal(turn.text, 'And tested.', 'the prompt resolves with the last turn')
    assert.deepEqual(session.prompts, ['/work-queue', 'You paused to ask: "Ship it?". The user chose: Approve. Continue with that decision.', 'Also add a test.'])
    const question = events.find(e => e.type === 'question')
    assert.ok(question && question.type === 'question')
    assert.equal(question.question.title, 'Ship it?')
    assert.equal(question.question.recommended, 'opt:0')
    assert.deepEqual(await takeInbox(inbox), [], 'nothing left, and nothing waited')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what waits when a turn ends goes in the order it came, one prompt at a time; one taken back while another runs is not sent', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const line = (value: unknown) => appendFileSync(inbox, JSON.stringify(value) + '\n')
    // While B runs, the person queues E and takes C back to edit it: the session's reading of the inbox puts the line
    // that takes it back where the drain reads it, as the CLI session does.
    const driver = new FakeDriver({
      respond: text => {
        if (text === 'B') {
          line({ kind: 'message', text: 'E', id: 'e', later: true })
          line({ kind: 'cancel', id: 'c' })
        }
        return { text: `did ${text}` }
      },
    })
    const session = await driver.start({ cwd: dir, onEvent: () => {} })
    for (const text of ['B', 'C', 'D']) line({ kind: 'message', text, id: text.toLowerCase(), later: true })
    const turn = await session.prompt('go', { inbox })
    assert.deepEqual(session.prompts, ['go', 'B', 'D', 'E'])
    assert.equal(turn.text, 'did E')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what waits behind a message whose turn fails waits on, before what comes since: none is lost', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-'))
  try {
    const inbox = join(dir, 'inbox.jsonl')
    for (const text of ['one', 'two', 'three']) await appendInbox(inbox, { kind: 'message', text })
    const session = {
      prompt: async () => {
        await appendInbox(inbox, { kind: 'message', text: 'four' })
        throw new Error('API Error: 529')
      },
    } as unknown as AgentProviderSession
    await assert.rejects(finishTurn(session, { text: 'done' }, { inbox }, () => {}), /529/)
    assert.deepEqual((await takeInbox(inbox)).map(line => line.kind === 'message' && line.text), ['two', 'three', 'four'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a turn that asks sends none of the messages queued for later while only those wait: they wait on for its answer', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const session = await new FakeDriver({ turns: [{ text: QUESTION }] }).start({ cwd: dir, onEvent: () => {} })
    await appendInbox(inbox, { kind: 'message', text: 'and the docs', id: 'm1', later: true })
    const turn = await session.prompt('/plan', { inbox, questionIn })
    assert.equal(turn.text, QUESTION)
    assert.deepEqual(session.prompts, ['/plan'])
    assert.deepEqual(await takeInbox(inbox), [{ kind: 'message', text: 'and the docs', id: 'm1', later: true }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a message is no question unless the caller reads one in it; a question asked with the agent\'s own tool is one either way', async () => {
  const dir = await scratch()
  try {
    const events: DriverEvent[] = []
    const session = await new FakeDriver({ turns: [{ text: QUESTION }, { text: 'Which one?', question: SHIP_IT }] }).start({ cwd: dir, onEvent: e => events.push(e) })
    await session.prompt('/plan')
    assert.equal(events.some(e => e.type === 'question'), false, 'a message the caller reads nothing in asks nothing')
    const asked = await session.prompt('go on')
    assert.deepEqual(asked.question, SHIP_IT)
    assert.deepEqual(events.filter(e => e.type === 'question'), [{ type: 'question', question: SHIP_IT }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a text attached to a prompt goes with that prompt alone: an inbox line it goes on to send carries the added sentence and no attached text', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const events: DriverEvent[] = []
    const session = await new FakeDriver({ turns: [{ text: 'Done.' }, { text: 'Tested.' }] }).start({ cwd: dir, onEvent: e => events.push(e) })
    await appendInbox(inbox, { kind: 'message', text: 'Also add a test.' })
    await session.prompt('/work-queue', { inbox, attached: [{ text: 'Found:\n["one entry"]' }], added: 'Commit your work.' })
    assert.deepEqual(session.prompts, ['/work-queue\n\nFound:\n["one entry"]\n\nCommit your work.', 'Also add a test.\n\nCommit your work.'])
    assert.deepEqual(events.filter(e => e.type === 'start'), [
      { type: 'start', prompt: '/work-queue', attached: 'Found:\n["one entry"]', attachedParts: [{ length: 20 }], added: 'Commit your work.' },
      { type: 'start', prompt: 'Also add a test.', added: 'Commit your work.' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('images go with their own prompt alone: an inbox line carries its own, and a line naming anything but an image is dropped', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const events: DriverEvent[] = []
    const first = `${'a'.repeat(64)}.png`
    const second = `${'b'.repeat(64)}.jpg`
    const session = await new FakeDriver({ turns: [{ text: 'Seen.' }, { text: 'Seen too.' }, { text: 'Done.' }] }).start({ cwd: dir, onEvent: e => events.push(e) })
    await appendInbox(inbox, { kind: 'message', text: 'And this one?', images: [second] })
    await appendInbox(inbox, { kind: 'message', text: 'Thanks.' })
    // A path is no image's name: the line goes, as a torn one does.
    await (await import('node:fs/promises')).appendFile(inbox, `${JSON.stringify({ kind: 'message', text: 'sneaky', images: ['/etc/passwd'] })}\n`)
    await session.prompt('What does it say?', { inbox, images: [first] })
    assert.deepEqual(events.filter(e => e.type === 'start'), [
      { type: 'start', prompt: 'What does it say?', images: [first] },
      { type: 'start', prompt: 'And this one?', images: [second] },
      { type: 'start', prompt: 'Thanks.' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a message of images or files alone needs no words; one with neither is dropped', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const image = { kind: 'message' as const, text: '', images: [`${'a'.repeat(64)}.png`] }
    const file = { kind: 'message' as const, text: '', files: [`${'b'.repeat(64)}/report.pdf`] }
    for (const line of [image, file, { kind: 'message' as const, text: ' ' }, { kind: 'message' as const, text: '', images: [], files: [] }]) await appendInbox(inbox, line)
    assert.deepEqual(await takeInbox(inbox), [image, file])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('files go with their own prompt alone, the agent told where each is; a line naming a path for one is dropped', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const events: DriverEvent[] = []
    const spec = `${'a'.repeat(64)}/spec.pdf`
    const logs = `${'b'.repeat(64)}/logs.zip`
    const session = await new FakeDriver({ turns: [{ text: 'Read.' }, { text: 'Unpacked.' }, { text: 'Done.' }] }).start({ cwd: dir, onEvent: e => events.push(e) })
    await appendInbox(inbox, { kind: 'message', text: 'And these logs?', files: [logs] })
    await appendInbox(inbox, { kind: 'message', text: 'Thanks.' })
    await (await import('node:fs/promises')).appendFile(inbox, `${JSON.stringify({ kind: 'message', text: 'sneaky', files: ['/etc/passwd'] })}\n`)
    await session.prompt('Read the spec', { inbox, files: [spec] })
    assert.deepEqual(events.filter(e => e.type === 'start'), [
      { type: 'start', prompt: 'Read the spec', files: [spec] },
      { type: 'start', prompt: 'And these logs?', files: [logs] },
      { type: 'start', prompt: 'Thanks.' },
    ])
    assert.match(session.prompts[0]!, /^Read the spec\n\nThe file this message goes with, kept on this computer outside your working folder .*:\n- .*\/[0-9a-f]{64}\/spec\.pdf$/)
    assert.match(session.prompts[1]!, /^And these logs\?\n\nThe file .*\n- .*\/logs\.zip$/)
    assert.equal(session.prompts[2], 'Thanks.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a message the agent is handed while it works is told where its own files are, not the files of the prompt it came during', async () => {
  const spec = `${'a'.repeat(64)}/spec.pdf`
  const logs = `${'b'.repeat(64)}/logs.zip`
  const sent = await steeredMessage({ kind: 'message', text: 'And these logs?', files: [logs] }, { files: [spec], added: 'Commit your work.' })
  assert.match(sent.words, /^And these logs\?\n\nThe file this message goes with, .*\n- .*\/logs\.zip\n\nCommit your work\.$/)
  assert.ok(!sent.words.includes('spec.pdf'))
})

test('a sentence added after a prompt follows every inbox line that prompt goes on to send', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const events: DriverEvent[] = []
    const session = await new FakeDriver({ turns: [{ text: 'Done.' }, { text: 'Tested.' }] }).start({ cwd: dir, onEvent: e => events.push(e) })
    await appendInbox(inbox, { kind: 'message', text: 'Also add a test.' })
    await session.prompt('/work-queue', { inbox, added: 'Commit your work.' })
    assert.deepEqual(session.prompts, ['/work-queue\n\nCommit your work.', 'Also add a test.\n\nCommit your work.'])
    assert.deepEqual(events.filter(e => e.type === 'start'), [
      { type: 'start', prompt: '/work-queue', added: 'Commit your work.' },
      { type: 'start', prompt: 'Also add a test.', added: 'Commit your work.' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the caller says what an inbox line changes, for it and the lines after it: a new sentence after it, say', async () => {
  const dir = await scratch()
  try {
    const inbox = join(dir, 'inbox.jsonl')
    const session = await new FakeDriver({ turns: [{ text: 'Done.' }, { text: 'Shipped.' }, { text: 'Tested.' }] }).start({ cwd: dir })
    await appendInbox(inbox, { kind: 'message', text: 'Ship it.', publish: 'pr' })
    await appendInbox(inbox, { kind: 'message', text: 'Also add a test.' })
    const seen: string[] = []
    await session.prompt('Fix it.', {
      inbox,
      added: 'Commit your work.',
      onInboxLine: async (line, sent) => {
        seen.push(line.kind === 'message' ? line.text : line.answer)
        return line.kind === 'message' && line.publish === 'pr' ? { ...sent, added: 'Open its pull request.' } : sent
      },
    })
    assert.deepEqual(seen, ['Ship it.', 'Also add a test.'], 'handed each line, in order')
    assert.deepEqual(session.prompts, ['Fix it.\n\nCommit your work.', 'Ship it.\n\nOpen its pull request.', 'Also add a test.\n\nOpen its pull request.'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the log: a card and a diary in the record shape, current as the turn streams, patched and ended by the caller', async () => {
  const dir = await scratch()
  try {
    const driver = new FakeDriver({ turns: [{ text: 'Working.', actions: ['Bash'], usage: { costUsd: 0.5, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 } }, { text: QUESTION }] })
    const session = await driver.start({ cwd: dir, log: { dir: join(dir, 'log'), card: { id: 'session-1', intent: '/work-queue', driver: 'fake', caller: { pid: 42 } } } })
    assert.ok(session.log)
    await session.prompt('/work-queue')
    await session.log.patch({ branch: 'agent-fix-it', caller: { host: 'box' } })
    await session.prompt('go on', { questionIn })
    await session.log.end('done')
    await session.log.settled()

    const card = JSON.parse(await readFile(join(dir, 'log', 'session-1.json'), 'utf8'))
    assert.equal(card.status, 'done')
    assert.equal(card.intent, '/work-queue')
    assert.equal(card.branch, 'agent-fix-it')
    assert.equal(card.cost, 0.5)
    assert.deepEqual(card.caller, { pid: 42, agentProviderSessionId: 'fake-session', host: 'box' })
    assert.ok(card.startedAt && card.endedAt)

    const lines = (await readFile(join(dir, 'log', 'session-1.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    // Every line says when it was written; the rest of each line is the event.
    for (const line of lines) assert.equal(new Date(line.at).toISOString(), line.at, `a time on ${line.kind}`)
    assert.equal(lines.at(-1).at, card.endedAt, 'the ended line and the card agree on the end')
    const diary = lines.map(({ at: _at, ...line }) => line)
    assert.deepEqual(diary.map(l => l.kind), ['start', 'agent-provider-session', 'action', 'said', 'result', 'cost', 'start', 'agent-provider-session', 'said', 'result', 'question', 'ended'])
    assert.deepEqual(diary[3], { kind: 'said', text: 'Working.' })
    assert.deepEqual(diary[5], { kind: 'cost', usd: 0.5 })
    assert.equal(diary[10].title, 'Ship it?')
    assert.deepEqual(diary[11], { kind: 'ended', status: 'done' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('promptLines keeps messages and answers in order, less what a later line took back', async () => {
  const { promptLines } = await import('./inbox.js')
  assert.deepEqual(
    promptLines([
      { kind: 'message', text: 'one', id: 'a' },
      { kind: 'now' },
      { kind: 'stop-task', task: 'b6pgvzpj0' },
      { kind: 'message', text: 'two', id: 'b' },
      { kind: 'answer', question: 'Which?', answer: 'Blue' },
      { kind: 'cancel', id: 'b' },
      { kind: 'message', text: 'three' },
    ]),
    [
      { kind: 'message', text: 'one', id: 'a' },
      { kind: 'answer', question: 'Which?', answer: 'Blue' },
      { kind: 'message', text: 'three' },
    ],
  )
})
