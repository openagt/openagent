import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { PassThrough, Readable } from 'node:stream'
import { CodexDriver, codexReady, parseCodexModels } from './codex.js'
import { CodexAppServerParser, codexAsyncQuestion, codexQuestion, parseCodexUsage } from './codex-app-server.js'
import { defaultCodexHome } from './codex-home.js'
import { AgentExitError, ConversationGoneError, keepImage, type Loaded, type SpawnLike, type SpawnedProcess, type Driver, type DriverEvent, type DriverPromptOptions } from '@openagt/agent-driver'

type Message = { method: string; params: Record<string, unknown> }
const note = (method: string, params: Record<string, unknown>): Message => ({ method, params })
const item = (started: boolean, fields: Record<string, unknown>) => note(started ? 'item/started' : 'item/completed', { item: fields, threadId: 'thread-1', turnId: 'turn-1' })
const delta = (itemId: string, text: string) => note('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId, delta: text })
const usage = (turnId: string, inputTokens: number, cachedInputTokens: number, outputTokens: number) =>
  note('thread/tokenUsage/updated', { threadId: 'thread-1', turnId, tokenUsage: { last: { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens: 0, totalTokens: inputTokens + outputTokens } } })
const completed = (status: string, error: Record<string, unknown> | null = null) => note('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', items: [], status, error } })

/** A real codex-cli 0.144.4 turn, shortened: "Create a file hello.txt containing hi, using a shell command". */
const REAL_TURN: Message[] = [
  note('turn/started', { threadId: 'thread-1', turn: { id: 'turn-1', items: [], status: 'inProgress' } }),
  item(true, { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'go' }] }),
  item(true, { type: 'agentMessage', id: 'msg_1', text: '', phase: 'commentary' }),
  delta('msg_1', 'I’ll'),
  delta('msg_1', ' create'),
  delta('msg_1', ' it.'),
  item(false, { type: 'agentMessage', id: 'msg_1', text: 'I’ll create it.', phase: 'commentary' }),
  item(true, { type: 'commandExecution', id: 'exec-1', command: `/bin/zsh -lc "printf 'hi' > hello.txt"`, status: 'inProgress' }),
  item(false, { type: 'commandExecution', id: 'exec-1', command: `/bin/zsh -lc "printf 'hi' > hello.txt"`, status: 'completed', exitCode: 0 }),
  usage('turn-1', 13536, 9984, 127),
  item(false, { type: 'reasoning', id: 'rs_1', summary: ['**Checking the file**'], content: [] }),
  item(true, { type: 'fileChange', id: 'fc_1', changes: [{ path: '/tmp/cx/hello.txt', kind: 'add' }], status: 'inProgress' }),
  item(true, { type: 'agentMessage', id: 'msg_2', text: '', phase: 'final_answer' }),
  delta('msg_2', 'Created'),
  delta('msg_2', ' hello.txt'),
  item(false, { type: 'agentMessage', id: 'msg_2', text: 'Created hello.txt', phase: 'final_answer' }),
  usage('turn-1', 13686, 13056, 25),
  completed('completed'),
]

/** How a {@link fakeAppServer} behaves. */
interface FakeServer {
  /** What it sends once the turn has started. Default {@link REAL_TURN}. */
  turn?: unknown[]
  /** What it sends when asked to interrupt the turn, after answering. */
  interrupted?: unknown[]
  /** What it sends right after answering `thread/resume`. */
  afterResume?: Message[]
  /** The method it refuses, with the message. */
  refuse?: { method: string; message: string }
  /** Exit on its own with this code once the turn has started, before the turn ends. */
  exitEarly?: number
  stderr?: string
  /** Raw lines it writes before anything else. */
  noise?: string[]
  /** The effort its answer to `thread/start` says the conversation thinks at. */
  reasoningEffort?: string
}

/** What a {@link fakeAppServer} was asked: the arguments, the environment, and every message it read. */
interface Seen {
  args: readonly string[]
  env: NodeJS.ProcessEnv
  messages: Record<string, unknown>[]
}

/** A fake `codex app-server`: answers the requests it reads on stdin, and exits once stdin closes. */
function fakeAppServer(server: FakeServer = {}, seen?: (s: Seen) => void): SpawnLike {
  return (_command, args, spawnOpts) => {
    const record: Seen = { args, env: spawnOpts.env, messages: [] }
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let closer: ((code: number | null) => void) | undefined
    let exited = false
    const exit = (code: number) => {
      if (exited) return
      exited = true
      stdout.end()
      stdout.on('end', () => setImmediate(() => (seen?.(record), closer?.(code))))
      stdout.resume()
    }
    const send = (msg: unknown) => stdout.write(JSON.stringify(msg) + '\n')
    // The conversation it answered: its turn is said on it, as a real server says a resumed one's.
    let thread = 'thread-1'
    const onThread = (msg: unknown) => {
      const params = (msg as Message).params
      return params?.['threadId'] === 'thread-1' ? { ...(msg as Message), params: { ...params, threadId: thread } } : msg
    }
    for (const line of server.noise ?? []) stdout.write(line + '\n')
    createInterface({ input: stdin }).on('line', line => {
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> }
      record.messages.push(msg)
      if (msg.id === undefined || msg.method === undefined) return
      if (server.refuse?.method === msg.method) return send({ id: msg.id, error: { code: -32600, message: server.refuse.message } })
      if (msg.method === 'initialize') return send({ id: msg.id, result: { userAgent: 'fake' } })
      if (msg.method === 'thread/start' || msg.method === 'thread/resume') {
        const threadId = msg.method === 'thread/resume' ? msg.params?.['threadId'] : 'thread-1'
        if (typeof threadId === 'string') thread = threadId
        send({ id: msg.id, result: { thread: { id: threadId }, model: 'gpt-5.6-terra', ...(server.reasoningEffort !== undefined ? { reasoningEffort: server.reasoningEffort } : { reasoningEffort: null }) } })
        if (msg.method === 'thread/resume') for (const m of server.afterResume ?? []) send(m)
        return
      }
      if (msg.method === 'turn/interrupt') {
        send({ id: msg.id, result: {} })
        for (const m of server.interrupted ?? []) send(onThread(m))
        return
      }
      if (msg.method === 'turn/start') {
        send({ id: msg.id, result: { turn: { id: 'turn-1', items: [], status: 'inProgress' } } })
        for (const m of server.turn ?? REAL_TURN) send(onThread(m))
        if (server.exitEarly !== undefined) exit(server.exitEarly)
      }
    })
    stdin.on('finish', () => exit(0))
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from(server.stderr ? [server.stderr] : []),
      stdin,
      on(event, listener) {
        if (event === 'close') closer = listener as (code: number | null) => void
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
}

/** The requests (and the one notification) a fake server read, as `method` → `params`. */
function requests(seen: Seen): { method: unknown; params: unknown }[] {
  return seen.messages.map(m => ({ method: m['method'], params: m['params'] }))
}

/** Runs one turn on a Codex driver with `opts` against a fake server, and answers what the server saw. */
async function spawnedWith(opts: ConstructorParameters<typeof CodexDriver>[0], start: { cwd?: string; system?: string; noTools?: boolean; env?: Record<string, string> } = {}, sent: DriverPromptOptions = {}): Promise<Seen> {
  let seen: Seen | undefined
  const session = await new CodexDriver({ spawn: fakeAppServer({}, s => (seen = s)), ...opts }).start({ cwd: '/ws', ...start })
  await session.prompt('go', sent)
  return seen!
}

test("a session's agent gets the session's own variables on top of the driver's environment", async () => {
  const seen = await spawnedWith({ env: { KEEP: 'yes', GH_TOKEN: 'the-person' } }, { env: { GH_TOKEN: 'the-session' } })
  assert.equal(seen.env['GH_TOKEN'], 'the-session')
  assert.equal(seen.env['KEEP'], 'yes')
})

test('a text attached to a prompt and a sentence added after it reach Codex as one message, the attached text between the two; the start event names each apart', async () => {
  const events: DriverEvent[] = []
  let seen: Seen | undefined
  const session = await new CodexDriver({ spawn: fakeAppServer({}, s => (seen = s)) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('/answer-comments', { attached: [{ text: 'Found:\n[1]', plugin: '@openagt/automations' }, { text: 'Brings comments.' }], found: 'Found:\n[1]', added: 'Commit your work.' })
  const turn = seen!.messages.find(m => m['method'] === 'turn/start')!['params'] as { input: { text: string }[] }
  assert.equal(turn.input[0]!.text, '/answer-comments\n\nFound:\n[1]\n\nBrings comments.\n\nCommit your work.')
  // What the scheduler's check found, named apart as well: the agent reads it only in the attached text.
  assert.deepEqual(events.find(e => e.type === 'start'), { type: 'start', prompt: '/answer-comments', attached: 'Found:\n[1]\n\nBrings comments.', attachedParts: [{ length: 10, plugin: '@openagt/automations' }, { length: 16 }], found: 'Found:\n[1]', added: 'Commit your work.' })
})

test('a Codex turn streams its messages word by word, what each tool call did, and its thoughts', async () => {
  const events: DriverEvent[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer() }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  const turn = await session.prompt('go')
  // Codex narrates as it goes; the last message is its answer, not the first.
  assert.equal(turn.text, 'Created hello.txt')
  assert.equal(turn.agentProviderSessionId, 'thread-1')
  assert.deepEqual(events.filter(e => e.type !== 'result'), [
    { type: 'start', prompt: 'go' },
    // Announced before anything else the turn streams: a turn stopped midway still leaves it.
    { type: 'agent-provider-session', agentProviderSessionId: 'thread-1' },
    { type: 'model', model: 'gpt-5.6-terra' },
    // Each piece carries the message so far, not the newest piece alone.
    { type: 'partial', text: 'I’ll' },
    { type: 'partial', text: 'I’ll create' },
    { type: 'partial', text: 'I’ll create it.' },
    { type: 'text', text: 'I’ll create it.' },
    { type: 'action', label: 'commandExecution', detail: "printf 'hi' > hello.txt", id: 'exec-1' },
    { type: 'context', tokens: 13_663 },
    { type: 'thought', text: '**Checking the file**' },
    { type: 'action', label: 'fileChange', detail: '/tmp/cx/hello.txt', id: 'fc_1' },
    // A new message starts from nothing.
    { type: 'partial', text: 'Created' },
    { type: 'partial', text: 'Created hello.txt' },
    { type: 'text', text: 'Created hello.txt' },
    { type: 'context', tokens: 13_711 },
  ])
  assert.ok(events.at(-1)?.type === 'result')
})

test('a Codex turn reports its tokens, summed over its model calls, but never a price (#540)', async () => {
  const session = await new CodexDriver({ spawn: fakeAppServer() }).start({ cwd: '/ws' })
  const { usage } = await session.prompt('go')
  assert.deepEqual(usage, {
    inputTokens: 3552 + 630, // each call's input minus its cached part
    outputTokens: 127 + 25,
    cacheReadTokens: 9984 + 13056,
    cacheCreationTokens: 0,
    // How full the conversation is, though, is the LAST call alone: its whole prompt and answer.
    // Summing the calls (27_328) would say the window holds twice what it does.
    contextTokens: 13_686 + 25,
  })
  // The tokens are real and reported; `costUsd: 0` would read as free, so it is absent.
  assert.equal('costUsd' in usage!, false)
})

test('a Codex turn says how full the conversation is after each model call, before it ends', async () => {
  const events: DriverEvent[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer() }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  // Each reading as it came, the turn's two calls, each before the next of the turn's steps.
  assert.deepEqual(events.filter(e => e.type === 'context'), [{ type: 'context', tokens: 13_536 + 127 }, { type: 'context', tokens: 13_686 + 25 }])
  assert.ok(events.findIndex(e => e.type === 'context') < events.findIndex(e => e.type === 'text' && e.text === 'Created hello.txt'))
})

test('a reading Codex counted itself says how full the conversation is by its total: once compacted, and once it no longer fits', async () => {
  const counted = (total: object, last: object) => {
    const none = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0 }
    return note('thread/tokenUsage/updated', { threadId: 'thread-1', turnId: 'turn-1', tokenUsage: { total: { ...none, ...total }, last: { ...none, ...last }, modelContextWindow: 272_000 } })
  }
  const events: DriverEvent[] = []
  const turn = [usage('turn-1', 250_000, 0, 900), counted({ inputTokens: 250_000, outputTokens: 900, totalTokens: 250_900 }, { totalTokens: 21_400 }), counted({ totalTokens: 272_000 }, { totalTokens: 21_100 }), counted({}, {}), completed('completed')]
  await (await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })).prompt('go')
  assert.deepEqual(events.flatMap(e => (e.type === 'context' ? [e.tokens] : [])), [250_900, 21_400, 272_000])
})

test('a resumed Codex conversation counts only its new turn\'s tokens', async () => {
  // On resume, Codex first repeats the reading of the conversation's last turn.
  const session = await new CodexDriver({ spawn: fakeAppServer({ afterResume: [usage('old-turn', 99999, 0, 999)] }) }).start({ cwd: '/ws', resumeAgentProviderSessionId: 'thread-0' })
  const { usage: counted } = await session.prompt('go on', { resume: true })
  assert.equal(counted?.outputTokens, 127 + 25)
})

test('parseCodexUsage splits the cached tokens out of the inclusive input total (#540)', () => {
  // Verbatim from codex-cli 0.144.4. `inputTokens` is the whole input, cached
  // included: repeating one prompt held it at 12218 while cached rose to 12032.
  const usage = parseCodexUsage({ inputTokens: 12218, cachedInputTokens: 12032, outputTokens: 6, reasoningOutputTokens: 0 })
  assert.deepEqual(usage, {
    inputTokens: 186,
    outputTokens: 6,
    cacheReadTokens: 12032,
    cacheCreationTokens: 0,
  })
})

test('parseCodexUsage does not double-count reasoning tokens (#540)', () => {
  // reasoningOutputTokens is a subset of outputTokens, as cachedInputTokens
  // is of inputTokens — adding it would inflate the count.
  const usage = parseCodexUsage({ inputTokens: 100, cachedInputTokens: 0, outputTokens: 500, reasoningOutputTokens: 400 })
  assert.equal(usage?.outputTokens, 500)
})

test('parseCodexUsage survives a missing or malformed payload (#540)', () => {
  assert.equal(parseCodexUsage(undefined), undefined)
  assert.equal(parseCodexUsage('nonsense'), undefined)
  // Absent fields read as 0 rather than NaN, and a nonsense cache count can never
  // push the uncached input negative.
  assert.deepEqual(parseCodexUsage({}), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })
  assert.deepEqual(parseCodexUsage({ inputTokens: 10, cachedInputTokens: 999 }), {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 10,
    cacheCreationTokens: 0,
  })
})

test('a Codex turn ignores noise that is not a message (#539)', async () => {
  // `null` is valid JSON, so it survives the parse and used to throw on the first field read —
  // inside a readline handler, which takes OpenAgent and every live agent with it.
  const session = await new CodexDriver({ spawn: fakeAppServer({ noise: ['WARNING: banner', '', 'null', '42', JSON.stringify({ method: 'warning' })] }) }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'Created hello.txt')
})

test('a Codex turn asks the app server for a sandboxed conversation in the workspace, never asking approval', async () => {
  const seen = await spawnedWith({}, { cwd: '/ws' })
  // Only the app server, with the agent's own question tool on: no bypass of the sandbox, and no prompt as an argument.
  assert.deepEqual([...seen.args], ['app-server', '-c', 'features.default_mode_request_user_input=true'])
  assert.deepEqual(requests(seen), [
    { method: 'initialize', params: { clientInfo: { name: 'agent-driver', version: '1' } } },
    { method: 'initialized', params: undefined },
    { method: 'thread/start', params: { cwd: '/ws', approvalPolicy: 'never', sandbox: 'workspace-write' } },
    { method: 'turn/start', params: { threadId: 'thread-1', input: [{ type: 'text', text: 'go', text_elements: [] }] } },
  ])
})

test('a prompt with images starts its turn with each image by its file on this computer, then its words, and a message handed over mid-turn takes its own', async () => {
  const home = await mkdtemp(join(tmpdir(), 'codex-images-'))
  const was = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = home
  try {
    const kept = await keepImage('image/png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    assert.ok(kept.ok)
    const gone = `${'e'.repeat(64)}.jpg`
    const file = join(home, 'openagent-images', kept.name)
    const seen = await spawnedWith({}, { cwd: '/ws' }, { images: [kept.name, gone] })
    assert.deepEqual(requests(seen).find(r => r.method === 'turn/start')?.params, {
      threadId: 'thread-1',
      input: [
        { type: 'localImage', path: file },
        { type: 'text', text: '(An image sent with this message is no longer on this computer.)', text_elements: [] },
        { type: 'text', text: 'go', text_elements: [] },
      ],
    })
    const { parser, written, answer, read } = talkedParser()
    parser.steer({ id: 'm1', text: 'And this?', words: 'And this?', images: [kept.name] })
    assert.deepEqual((written.at(-1)!['params'] as { input: unknown }).input, [{ type: 'localImage', path: file }, { type: 'text', text: 'And this?', text_elements: [] }])
    assert.deepEqual([...answer({}), ...read('m1')], [{ type: 'steered', text: 'And this?', id: 'm1', images: [kept.name] }])
    // With no words, the images go alone.
    parser.steer({ id: 'm2', text: '', words: '', images: [kept.name] })
    assert.deepEqual((written.at(-1)!['params'] as { input: unknown }).input, [{ type: 'localImage', path: file }])
  } finally {
    if (was === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = was
    await rm(home, { recursive: true, force: true })
  }
})

test('a session with nothing to do in its folder is started without what it would do it with', async () => {
  const bare = await spawnedWith({}, { cwd: '/ws', noTools: true })
  const off = [...bare.args].filter(arg => arg.startsWith('features.')).map(arg => arg.replace(/^features\.|=false$/g, ''))
  // Codex has no one switch for it: its shell, its exec and the rest ride on feature flags, which
  // go off one by one. A name Codex no longer knows is ignored by it rather than refused, so the
  // list ageing costs the saving and never the session.
  assert.ok(off.includes('shell_tool') && off.includes('unified_exec'), 'the tools it would run things with')
  assert.ok(off.includes('apps') && off.includes('plugins') && off.includes('browser_use'), 'and what it would reach out with')
  assert.equal(off.length, 13)
  assert.equal([...bare.args].filter(arg => arg === '-c').length, off.length, 'each one its own override')
  assert.ok(!bare.args.includes('features.default_mode_request_user_input=true'), 'nor its question tool, for nothing to ask about')
  // Every other session is started as it always was, its question tool on.
  const usual = await spawnedWith({}, { cwd: '/ws' })
  assert.deepEqual([...usual.args].filter(arg => arg.startsWith('features.')), ['features.default_mode_request_user_input=true'], 'nothing turned off for a session with work to do')
})

test('CodexDriver tells Codex how hard to think when the caller asked, and says nothing when it did not', async () => {
  const asked = await spawnedWith({}, { cwd: '/ws' }, { effort: 'xhigh' })
  assert.deepEqual([...asked.args], ['app-server', '-c', 'model_reasoning_effort="xhigh"', '-c', 'features.default_mode_request_user_input=true'])
  const plain = await spawnedWith({}, { cwd: '/ws' })
  assert.ok(![...plain.args].some(arg => arg.includes('model_reasoning_effort')), 'Codex thinks as it does by default')
})

test('CodexDriver makes the git dir writable, so a plain checkout can commit (#1747)', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'codex-git-')))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const seen = await spawnedWith({}, { cwd: dir })
    // `workspace-write` keeps a root `.git/` read-only; without this the commit fails on `.git/index.lock`.
    assert.deepEqual([...seen.args], ['app-server', '-c', `sandbox_workspace_write.writable_roots=["${join(dir, '.git')}"]`, '-c', 'features.default_mode_request_user_input=true'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CodexDriver widens no read-only sandbox, even in a repository (#1747)', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'codex-git-')))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const seen = await spawnedWith({ sandbox: 'read-only' }, { cwd: dir })
    assert.deepEqual([...seen.args], ['app-server', '-c', 'features.default_mode_request_user_input=true'])
    assert.equal(requests(seen)[2]!.params && (requests(seen)[2]!.params as Record<string, unknown>)['sandbox'], 'read-only')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CodexDriver gives the framing as Codex\'s developer instructions, the prompt alone as the input', async () => {
  let seen: Seen | undefined
  const session = await new CodexDriver({ spawn: fakeAppServer({}, s => (seen = s)) }).start({ cwd: '/ws', system: 'You are careful.' })
  await session.prompt('do the thing', { system: 'Also: be brief.' })
  const [, , thread, turn] = requests(seen!)
  assert.equal((thread!.params as Record<string, unknown>)['developerInstructions'], 'You are careful.\n\nAlso: be brief.')
  assert.deepEqual((turn!.params as Record<string, unknown>)['input'], [{ type: 'text', text: 'do the thing', text_elements: [] }])
})

test("each prompt's turn runs on that prompt's model and effort: a resumed conversation goes on with another (#3004)", async () => {
  const seen: Seen[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer({}, s => seen.push(s)) }).start({ cwd: '/ws' })
  await session.prompt('build it', { model: 'gpt-5.5', effort: 'high' })
  await session.prompt('go on', { resume: true, model: 'gpt-6-sol' })
  const thread = (s: Seen) => requests(s)[2]!
  assert.deepEqual([thread(seen[0]!).method, (thread(seen[0]!).params as { model?: string }).model], ['thread/start', 'gpt-5.5'])
  assert.deepEqual([thread(seen[1]!).method, (thread(seen[1]!).params as { model?: string }).model], ['thread/resume', 'gpt-6-sol'])
  const effort = (s: Seen) => [...s.args].filter(arg => arg.startsWith('model_reasoning_effort='))
  assert.deepEqual(seen.map(effort), [['model_reasoning_effort="high"'], []], "the second at its model's own level")
})

test("CodexDriver names the folder of a session's skills before each conversation opens, a resumed one too", async () => {
  const seen: Seen[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer({}, s => seen.push(s)) }).start({ cwd: '/ws', skillsFolder: '/ws/.branches/agent-r1' })
  await session.prompt('build it')
  await session.prompt('and the tests?', { resume: true })
  for (const [at, opens] of ['thread/start', 'thread/resume'].entries()) {
    const [, , skills, thread] = requests(seen[at]!)
    assert.deepEqual(skills, { method: 'skills/extraRoots/set', params: { extraRoots: [join('/ws/.branches/agent-r1', '.agents', 'skills')] } })
    assert.equal(thread!.method, opens)
  }
})

test('CodexDriver continues its conversation on a resume prompt, and only then', async () => {
  const seen: Seen[] = []
  const driver = new CodexDriver({ spawn: fakeAppServer({}, s => seen.push(s)) })
  const session = await driver.start({ cwd: '/ws', system: 'FRAMING' })
  await session.prompt('build it', { resume: true, model: 'gpt-5.5' })
  await session.prompt('and the tests?', { resume: true, model: 'gpt-5.5' })
  await session.prompt('something new')
  const thread = (s: Seen) => requests(s)[2]!
  assert.deepEqual(thread(seen[0]!), { method: 'thread/start', params: { cwd: '/ws', approvalPolicy: 'never', sandbox: 'workspace-write', model: 'gpt-5.5', developerInstructions: 'FRAMING' } }, 'no turn yet: nothing to resume, a fresh conversation')
  // The resumed conversation already carries its framing.
  assert.deepEqual(thread(seen[1]!), { method: 'thread/resume', params: { cwd: '/ws', approvalPolicy: 'never', sandbox: 'workspace-write', model: 'gpt-5.5', threadId: 'thread-1' } })
  assert.equal(thread(seen[2]!).method, 'thread/start', 'a prompt that does not ask to resume starts fresh')
})

test('CodexDriver says a conversation Codex has no record of is gone, and sends nothing of the refused turn', async () => {
  const events: DriverEvent[] = []
  // Codex's own refusal, as codex-cli 0.144.4 gives it.
  const spawn = fakeAppServer({ refuse: { method: 'thread/resume', message: 'no rollout found for thread id thread-0' } })
  const session = await new CodexDriver({ spawn }).start({ cwd: '/ws', resumeAgentProviderSessionId: 'thread-0', onEvent: e => events.push(e) })
  await assert.rejects(session.prompt('go on', { resume: true }), (err: unknown) => err instanceof ConversationGoneError && err.agentProviderSessionId === 'thread-0')
  assert.equal(events.length, 0)
})

test('CodexDriver resumes the conversation a session was started for, under the sandbox given', async () => {
  let seen: Seen | undefined
  const driver = new CodexDriver({ sandbox: 'danger-full-access', spawn: fakeAppServer({}, s => (seen = s)) })
  const session = await driver.start({ cwd: '/ws', resumeAgentProviderSessionId: 'thread-0' })
  const turn = await session.prompt('go on', { resume: true })
  assert.deepEqual(requests(seen!)[2], { method: 'thread/resume', params: { cwd: '/ws', approvalPolicy: 'never', sandbox: 'danger-full-access', threadId: 'thread-0' } })
  assert.equal(turn.agentProviderSessionId, 'thread-0')
})

test('CodexDriver cannot report its usage, so it says so by omission (#539)', () => {
  // The seam is optional precisely for this: no readAccountUsage means no consumption
  // limits for Codex, rather than a made-up number.
  const driver: Driver = new CodexDriver()
  assert.equal(driver.readAccountUsage, undefined)
})

test('a request the Codex app server makes of its own is answered with a refusal, and the turn goes on', async () => {
  let seen: Seen | undefined
  const approval = { id: 'req-1', method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'exec-1' } }
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn: [approval as unknown as Message, ...REAL_TURN] }, s => (seen = s)) }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'Created hello.txt')
  assert.deepEqual(seen!.messages.find(m => m['id'] === 'req-1'), { id: 'req-1', error: { code: -32601, message: 'agent-driver answers no requests' } })
})

// A real refusal from codex-cli 0.144.4 on a ChatGPT login: the API's error body, wrapped as JSON.
const REFUSED = JSON.stringify({ type: 'error', status: 400, error: { type: 'invalid_request_error', message: "The 'gpt-5' model is not supported when using Codex with a ChatGPT account." } })

test('a Codex turn that failed fails with Codex\'s reason, though the app server exits cleanly', async () => {
  const events: DriverEvent[] = []
  const failed = [note('turn/started', { turn: { id: 'turn-1' } }), completed('failed', { message: REFUSED, codexErrorInfo: 'other', additionalDetails: null })]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn: failed }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await assert.rejects(() => session.prompt('go'), (err: Error) => {
    // The sentence inside the API's refusal, and "failed", not "exited (0)".
    assert.equal(err.message, "codex failed: The 'gpt-5' model is not supported when using Codex with a ChatGPT account.")
    // The parts apart, for a caller that already showed the reason from the error event.
    assert.ok(err instanceof AgentExitError)
    assert.equal(err.exit, 'codex failed')
    assert.equal(err.reason, "The 'gpt-5' model is not supported when using Codex with a ChatGPT account.")
    return true
  })
  assert.deepEqual(events.at(-1), { type: 'error', message: "The 'gpt-5' model is not supported when using Codex with a ChatGPT account." })
  // A message that is not the API's JSON is the reason as it is; a turn ended with no error says how it ended.
  const plain = await new CodexDriver({ spawn: fakeAppServer({ turn: [completed('failed', { message: 'unexpected status 404 Not Found' })] }) }).start({ cwd: '/ws' })
  await assert.rejects(() => plain.prompt('go'), /codex failed: unexpected status 404 Not Found/)
  const interrupted = await new CodexDriver({ spawn: fakeAppServer({ turn: [completed('interrupted')] }) }).start({ cwd: '/ws' })
  await assert.rejects(() => interrupted.prompt('go'), /codex failed: Codex's turn ended interrupted/)
})

test('a request Codex refuses fails the turn with its reason, and says it', async () => {
  const events: DriverEvent[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer({ refuse: { method: 'thread/resume', message: 'the thread is busy' } }) }).start({ cwd: '/ws', resumeAgentProviderSessionId: 'thread-0', onEvent: e => events.push(e) })
  await assert.rejects(() => session.prompt('go on', { resume: true }), (err: unknown) => !(err instanceof ConversationGoneError) && /codex failed: the thread is busy/.test(String(err)))
  assert.deepEqual(events.map(e => e.type), ['start', 'error'], 'held back until the turn failed, then sent')
})

test('a Codex app server that exits before its turn ends fails the turn', async () => {
  const unfinished = [note('turn/started', { turn: { id: 'turn-1' } }), item(false, { type: 'agentMessage', id: 'msg_1', text: 'Half' })]
  // A crash: what it wrote on stderr is the reason.
  const crashed = await new CodexDriver({ spawn: fakeAppServer({ turn: unfinished, exitEarly: 1, stderr: 'thread panicked' }) }).start({ cwd: '/ws' })
  await assert.rejects(() => crashed.prompt('go'), /codex exited \(1\): thread panicked/)
  // A clean exit with the turn unfinished is no answer either.
  const quiet = await new CodexDriver({ spawn: fakeAppServer({ turn: unfinished, exitEarly: 0 }) }).start({ cwd: '/ws' })
  await assert.rejects(() => quiet.prompt('go'), /codex failed: the turn did not finish/)
})

test('a Codex turn that fails keeps its session id on the log: a later resume continues the same thread', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-log-'))
  try {
    let seen: Seen | undefined
    const driver = new CodexDriver({ spawn: fakeAppServer({ turn: REAL_TURN.slice(0, 4), exitEarly: 1 }, s => (seen = s)) })
    const session = await driver.start({ cwd: dir, log: { dir, card: { id: 'r1' } } })
    await assert.rejects(session.prompt('build it'), /exited \(1\)/)
    await session.log!.settled()
    assert.equal(session.log!.card.caller?.['agentProviderSessionId'], 'thread-1')
    assert.equal(session.log!.card.model, 'gpt-5.6-terra')
    // The session's own next message goes on with it too.
    await assert.rejects(session.prompt('go on', { resume: true }), /exited \(1\)/)
    await session.log!.settled()
    assert.equal((requests(seen!)[2]!.params as { threadId?: unknown }).threadId, 'thread-1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CodexDriver given no setup parts runs Codex as it is, in the person\'s own home', async () => {
  const { args, env } = await spawnedWith({ env: { PATH: '/bin' } })
  assert.ok(!args.some(arg => arg.startsWith('features.') && arg.endsWith('=false')), 'no part of it turned off')
  assert.equal(env['CODEX_HOME'], undefined)
})

test('CodexDriver turns memory and connectors off with Codex\'s own feature switches, each alone', async () => {
  const both = await spawnedWith({ env: {}, personal: { memory: false, connectors: false, skills: true } })
  assert.deepEqual(both.args.filter((_, i, all) => all[i - 1] === '-c' && all[i]!.startsWith('features.') && all[i]!.endsWith('=false')), ['features.memories=false', 'features.apps=false', 'features.plugins=false'])
  assert.equal(both.env['CODEX_HOME'], undefined, 'skills on: the person\'s own home')
  const memoryOn = await spawnedWith({ env: {}, personal: { memory: true, connectors: false, skills: true } })
  assert.ok(!memoryOn.args.includes('features.memories=false'))
  assert.ok(memoryOn.args.includes('features.plugins=false'))
  const connectorsOn = await spawnedWith({ env: {}, personal: { memory: false, connectors: true, skills: true } })
  assert.ok(connectorsOn.args.includes('features.memories=false'))
  assert.ok(!connectorsOn.args.includes('features.apps=false') && !connectorsOn.args.includes('features.plugins=false'))
})

test('CodexDriver with skills off runs from a kept home that holds only a link to the person\'s login', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-home-'))
  try {
    const personal = join(dir, 'personal')
    const home = join(dir, 'state', 'codex-home')
    await mkdir(personal)
    await writeFile(join(personal, 'auth.json'), '{}')
    const skillsOff = { env: { CODEX_HOME: personal }, codexHome: home, personal: { memory: true, connectors: true, skills: false } }
    const first = await spawnedWith(skillsOff)
    assert.equal(first.env['CODEX_HOME'], home)
    assert.ok((await lstat(join(home, 'auth.json'))).isSymbolicLink())
    assert.equal(await readlink(join(home, 'auth.json')), join(personal, 'auth.json'))
    // What Codex saved there (its conversations) stays; a link pointing elsewhere is put back.
    await writeFile(join(home, 'session.jsonl'), 'kept')
    await rm(join(home, 'auth.json'))
    await symlink(join(dir, 'elsewhere.json'), join(home, 'auth.json'))
    await spawnedWith(skillsOff)
    assert.equal(await readlink(join(home, 'auth.json')), join(personal, 'auth.json'))
    assert.equal(await readFile(join(home, 'session.jsonl'), 'utf8'), 'kept')
    // A login Codex saved over the link, newer than the person's, reaches the person's file first.
    await rm(join(home, 'auth.json'))
    await writeFile(join(home, 'auth.json'), 'refreshed')
    await utimes(join(personal, 'auth.json'), new Date(0), new Date(0))
    await spawnedWith(skillsOff)
    assert.equal(await readFile(join(personal, 'auth.json'), 'utf8'), 'refreshed')
    assert.equal(await readlink(join(home, 'auth.json')), join(personal, 'auth.json'))
    // An older one does not overwrite it.
    await rm(join(home, 'auth.json'))
    await writeFile(join(home, 'auth.json'), 'stale')
    await utimes(join(home, 'auth.json'), new Date(0), new Date(0))
    await spawnedWith(skillsOff)
    assert.equal(await readFile(join(personal, 'auth.json'), 'utf8'), 'refreshed')
    // Two sessions starting at once over a saved login both start, and the person's login survives whole.
    await rm(join(home, 'auth.json'))
    await writeFile(join(home, 'auth.json'), 'refreshed again')
    await Promise.all([spawnedWith(skillsOff), spawnedWith(skillsOff)])
    assert.equal(await readFile(join(personal, 'auth.json'), 'utf8'), 'refreshed again')
    assert.equal(await readlink(join(home, 'auth.json')), join(personal, 'auth.json'))
    // Two sessions starting at once both start: with no link yet, and with a link pointing elsewhere.
    await rm(join(home, 'auth.json'))
    await Promise.all([spawnedWith(skillsOff), spawnedWith(skillsOff)])
    await rm(join(home, 'auth.json'))
    await symlink(join(dir, 'elsewhere.json'), join(home, 'auth.json'))
    await Promise.all([spawnedWith(skillsOff), spawnedWith(skillsOff)])
    assert.equal(await readlink(join(home, 'auth.json')), join(personal, 'auth.json'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a Codex home that is the person\'s own is left as it is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-home-'))
  try {
    await writeFile(join(dir, 'auth.json'), '{}')
    await symlink(dir, `${dir}-alias`)
    const { env } = await spawnedWith({ env: { CODEX_HOME: dir }, codexHome: `${dir}-alias`, personal: { memory: true, connectors: true, skills: false } })
    assert.equal(env['CODEX_HOME'], `${dir}-alias`)
    assert.ok((await lstat(join(dir, 'auth.json'))).isFile())
  } finally {
    await rm(`${dir}-alias`, { force: true })
    await rm(dir, { recursive: true, force: true })
  }
})

test('the kept Codex home is under the state directory', () => {
  assert.equal(defaultCodexHome({ XDG_STATE_HOME: '/state' }), '/state/agent-driver/codex-home')
  assert.equal(defaultCodexHome({ HOME: '/home/me' }), '/home/me/.local/state/agent-driver/codex-home')
})

test('codexReady asks codex, and warns about ~/.agents/skills only when skills are off and it holds some', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agents-skills-'))
  try {
    const probed: string[] = []
    const probe = (bin: string, args: readonly string[]) => (probed.push(bin), Promise.resolve({ ok: true, output: args[0] === '--version' ? '0.144.4' : 'Logged in using ChatGPT' }))
    const base = { probe, isRoot: () => false, agentsSkills: dir }
    assert.deepEqual(await codexReady({ ...base, personal: { memory: false, connectors: false, skills: false } }), { problems: [], warnings: [] }, 'an empty folder')
    await mkdir(join(dir, 'my-skill'))
    const off = await codexReady({ ...base, personal: { memory: false, connectors: false, skills: false } })
    assert.deepEqual(off.problems, [])
    assert.equal(off.warnings.length, 1)
    assert.match(off.warnings[0]!, /even with `skills` off/)
    assert.ok(off.warnings[0]!.includes(dir))
    assert.deepEqual((await codexReady({ ...base, personal: { memory: false, connectors: false, skills: true } })).warnings, [], 'skills on: nothing to warn about')
    const memoryOn = await codexReady({ ...base, personal: { memory: true, connectors: false, skills: false } })
    assert.equal(memoryOn.warnings.length, 2)
    assert.match(memoryOn.warnings[1]!, /`memory` has no effect for Codex while `skills` is off/)
    assert.equal((await codexReady({ ...base, personal: { memory: true, connectors: false, skills: true } })).warnings.length, 0)
    assert.deepEqual((await codexReady(base)).warnings, [], 'no setup given: Codex as it is')
    assert.ok(probed.every(bin => bin === 'codex'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('codexReady reads "Not logged in" as no, also off stderr, and a missing codex points at its install', async () => {
  const out = await codexReady({ isRoot: () => false, probe: (_bin, args) => Promise.resolve(args[0] === '--version' ? { ok: true, output: '0.144.4' } : { ok: false, output: 'Not logged in' }) })
  assert.match(out.problems[0]!, /codex login/)
  const missing = await codexReady({ isRoot: () => false, probe: () => Promise.resolve({ ok: false, output: '' }) })
  assert.match(missing.problems[0]!, /`codex` not found.*openai\.com\/codex/)
})

/** `codex debug models` on codex-cli 0.144, cut to the fields read. */
const CATALOG = JSON.stringify({
  models: [
    { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide', priority: 3 },
    { slug: 'gpt-5.5', display_name: 'GPT-5.5', visibility: 'list', priority: 12 },
    { slug: 'gpt-5.6-terra', display_name: 'GPT-5.6-Terra', visibility: 'list', priority: 7, context_window: 272_000, max_context_window: 872_000, supported_reasoning_levels: [{ effort: 'low', description: 'Fast responses with lighter reasoning' }, { effort: 'medium', description: 'Balances speed and reasoning depth for everyday tasks' }, { effort: 'high' }], default_reasoning_level: 'medium' },
    { slug: 'gpt-5.6-luna', display_name: 'GPT-5.6-Luna', visibility: 'list', priority: 8 },
  ],
})

test('parseCodexModels keeps the models Codex lists, in its own order', () => {
  assert.deepEqual(parseCodexModels(CATALOG), {
    models: [
      // Codex says these itself: what the model may think at and what each level is (`high` it does not describe here), what it thinks at when none is picked, and how much it holds.
      { id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra', efforts: [{ id: 'low', description: 'Fast responses with lighter reasoning' }, { id: 'medium', description: 'Balances speed and reasoning depth for everyday tasks' }, { id: 'high' }], defaultEffort: 'medium', contextWindow: 272_000 },
      { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' },
      { id: 'gpt-5.5', name: 'GPT-5.5' },
    ],
  })
  assert.ok('error' in parseCodexModels('Reading config...'))
})

/** A fake process that prints the given lines then closes: a one-shot command, not the app server. */
function fakeSpawn(lines: string[], onSpawn?: (args: readonly string[]) => void, code = 0): SpawnLike {
  return (_command, args) => {
    const stdout = Readable.from([lines.map(l => l + '\n').join('')])
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin: new PassThrough(),
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (onSpawn?.(args), (listener as (c: number | null) => void)(code)))
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
}

test("the model a Codex conversation runs on is said with its effort: the one Codex reports, else its model's default from Codex's list, read once a session; with one picked the list is not read", async () => {
  const run = async (server: FakeServer, effort?: string) => {
    const events: DriverEvent[] = []
    const asked: string[] = []
    const app = fakeAppServer(server)
    const spawn: SpawnLike = (command, args, opts) => (args[0] === 'debug' ? (asked.push(args.join(' ')), fakeSpawn([CATALOG])(command, args, opts)) : app(command, args, opts))
    const session = await new CodexDriver({ spawn }).start({ cwd: '/ws', onEvent: e => events.push(e) })
    await session.prompt('go', effort !== undefined ? { effort } : {})
    await session.prompt('again', { resume: true, ...(effort !== undefined ? { effort } : {}) })
    // The list's answer comes on its own time, after the model was first said.
    for (let i = 0; i < 50 && server.reasoningEffort === undefined && effort === undefined && events.filter(e => e.type === 'model' && e.effort !== undefined).length < 2; i++) await new Promise(r => setTimeout(r, 10))
    return { models: events.filter(e => e.type === 'model'), asked }
  }
  const reported = await run({ reasoningEffort: 'high' })
  assert.deepEqual(reported.models, [{ type: 'model', model: 'gpt-5.6-terra', effort: 'high' }, { type: 'model', model: 'gpt-5.6-terra', effort: 'high' }])
  assert.deepEqual(reported.asked, [], 'Codex said it: its list is not read')
  const defaulted = await run({})
  assert.deepEqual(defaulted.models.filter(e => e.type === 'model' && e.effort !== undefined), [{ type: 'model', model: 'gpt-5.6-terra', effort: 'medium' }, { type: 'model', model: 'gpt-5.6-terra', effort: 'medium' }])
  assert.deepEqual(defaulted.asked, ['debug models'], 'read once for the session')
  assert.deepEqual((await run({}, 'low')).asked, [], 'picked: its list is not read')
})

test("CodexDriver caps a session's context where its model holds more, as Codex's auto-compact threshold, prompt by prompt; a model that holds less, and no cap, are left to Codex", async () => {
  const run = async (model: string | undefined, ...caps: (number | undefined)[]) => {
    const seen: Seen[] = []
    const app = fakeAppServer({}, s => seen.push(s))
    const catalog = JSON.stringify({ models: [{ slug: 'gpt-big', display_name: 'GPT-Big', visibility: 'list', priority: 1, context_window: 1_000_000 }, { slug: 'gpt-5.6-terra', display_name: 'GPT-5.6-Terra', visibility: 'list', priority: 2, context_window: 272_000 }] })
    const spawn: SpawnLike = (command, args, opts) => (args[0] === 'debug' ? fakeSpawn([catalog])(command, args, opts) : app(command, args, opts))
    const session = await new CodexDriver({ spawn }).start({ cwd: '/ws' })
    for (const cap of caps) await session.prompt('go', { ...(model !== undefined ? { model } : {}), ...(cap !== undefined ? { contextCap: cap } : {}) })
    return seen.map(one => [...one.args].filter(arg => arg.startsWith('model_auto_compact_token_limit=')))
  }
  assert.deepEqual(await run('gpt-big', 500_000), [['model_auto_compact_token_limit=500000']])
  assert.deepEqual(await run(undefined, 500_000), [['model_auto_compact_token_limit=500000']], 'its default model, the first it lists')
  assert.deepEqual(await run('gpt-5.6-terra', 500_000), [[]], 'a 272k model compacts by its own window')
  assert.deepEqual(await run('gpt-big', undefined), [[]], 'the full window')
  assert.deepEqual(await run('gpt-big', 500_000, 200_000, undefined), [['model_auto_compact_token_limit=500000'], ['model_auto_compact_token_limit=200000'], []], 'each prompt’s process with the cap it goes with')
})

test('CodexDriver.listModels asks `codex debug models`, and says why when Codex fails', async () => {
  let asked: readonly string[] = []
  const models = await new CodexDriver({ spawn: fakeSpawn([CATALOG], args => (asked = args)) }).listModels()
  assert.deepEqual(asked, ['debug', 'models'])
  assert.equal(models.length, 3)
  await assert.rejects(new CodexDriver({ spawn: fakeSpawn([], undefined, 1) }).listModels(), /`codex debug models` failed \(code 1\)/)
  // A Codex that is not on this computer: its error carries the code, for the reader to say so.
  await assert.rejects(new CodexDriver({ bin: '/nonexistent-openagent-test/codex' }).listModels(), { code: 'ENOENT', message: /could not start/ })
})

test('CodexDriver.bundledModels asks `codex debug models --bundled`: the models Codex ships with, cut to the ones it lists; says why when it cannot', async () => {
  let asked: readonly string[] = []
  const models = await new CodexDriver({ spawn: fakeSpawn([CATALOG], args => (asked = args)) }).bundledModels()
  assert.deepEqual(asked, ['debug', 'models', '--bundled'])
  assert.equal(models.length, 3)
  await assert.rejects(new CodexDriver({ spawn: fakeSpawn([], undefined, 2) }).bundledModels(), /`codex debug models --bundled` failed \(code 2\)/)
})

test('a Codex change to files that finished says each file it changed: lines added and removed, and the files it made', async () => {
  const events: DriverEvent[] = []
  const change = (id: string, changes: unknown[], status = 'completed') => item(false, { type: 'fileChange', id, changes, status })
  // Its headers are no lines of the file; a removed `-- note` and an added `++i;` are.
  const patch = '--- a/x.txt\n+++ b/x.txt\n@@ -1,4 +1,5 @@\n one\n-two\n--- note\n+TWO\n+two and a half\n+++i;\n three\n'
  const turn = [
    // A changed file's diff is a patch; an added file's is its content, or a patch; a deleted file's the same.
    change('fc_1', [
      { path: '/ws/x.txt', kind: { type: 'update', move_path: null }, diff: patch },
      { path: '/ws/new.txt', kind: { type: 'add' }, diff: 'one\ntwo\nthree\n' },
      { path: '/ws/new2.txt', kind: 'add', diff: '@@ -0,0 +1,2 @@\n+a\n+b\n' },
      { path: '/ws/gone.txt', kind: { type: 'delete' }, diff: 'bye\nbye\n' },
      // An added file whose own content holds a line like a hunk's is content all the same.
      { path: '/ws/new.diff', kind: 'add', diff: 'notes\n@@ -1 +1 @@\n+x\n' },
      { path: '/ws/gone2.txt', kind: 'delete', diff: '@@ -1 +0,0 @@\n-bye\n' },
      // A file moved is where it went.
      { path: '/ws/from.txt', kind: { type: 'update', move_path: '/ws/to.txt' }, diff: patch },
      // No diff given: the file is named, with no size. No path: nothing to name.
      { path: '/ws/bare.txt', kind: 'update' },
      { kind: 'add', diff: 'x' },
      'not a change',
    ]),
    // A change that did not go through changed nothing; neither does one still going on.
    change('fc_2', [{ path: '/ws/no.txt', kind: 'add', diff: 'x\n' }], 'failed'),
    change('fc_3', [{ path: '/ws/no.txt', kind: 'add', diff: 'x\n' }], 'declined'),
    item(true, { type: 'fileChange', id: 'fc_4', changes: [{ path: '/ws/later.txt', kind: 'add', diff: 'x\n' }], status: 'inProgress' }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'Done', phase: 'final_answer' }),
    completed('completed'),
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  assert.deepEqual(events.filter(e => e.type === 'output'), [
    {
      type: 'output',
      id: 'fc_1',
      text: '',
      changed: [
        { path: '/ws/x.txt', added: 3, removed: 2 },
        { path: '/ws/new.txt', added: 3, removed: 0, created: true },
        { path: '/ws/new2.txt', added: 2, removed: 0, created: true },
        { path: '/ws/gone.txt', added: 0, removed: 2 },
        { path: '/ws/new.diff', added: 3, removed: 0, created: true },
        { path: '/ws/gone2.txt', added: 0, removed: 1 },
        { path: '/ws/to.txt', added: 3, removed: 2 },
        { path: '/ws/bare.txt', added: 0, removed: 0 },
      ],
    },
    { type: 'output', id: 'fc_2', text: '', failed: true },
    { type: 'output', id: 'fc_3', text: '', failed: true },
  ])
  await session.dispose()
})

test('a search of the web is said once it is over, by what it looked for or the page it opened: as it starts, Codex says neither', async () => {
  const events: DriverEvent[] = []
  const search = (done: boolean, id: string, fields: Record<string, unknown>) => item(!done, { type: 'webSearch', id, ...fields })
  const turn = [
    search(false, 'ws_1', { query: '', action: { type: 'other' } }),
    search(true, 'ws_1', { query: 'vitest docs', action: { type: 'search', query: 'vitest docs', queries: ['vitest docs', 'vitest api'] } }),
    search(false, 'ws_2', { query: '', action: { type: 'other' } }),
    search(true, 'ws_2', { query: '', action: { type: 'search', query: null, queries: ['jsdom layout'] } }),
    search(true, 'ws_3', { query: 'https://vitest.dev', action: { type: 'openPage', url: 'https://vitest.dev' } }),
    search(true, 'ws_4', { query: "'pool' in https://vitest.dev", action: { type: 'findInPage', url: 'https://vitest.dev', pattern: 'pool' } }),
    search(true, 'ws_5', { query: '', action: null }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'Done', phase: 'final_answer' }),
    completed('completed'),
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  assert.deepEqual(events.filter(e => e.type === 'action'), [
    { type: 'action', label: 'webSearch', detail: 'vitest docs', id: 'ws_1' },
    { type: 'action', label: 'webSearch', detail: 'jsdom layout', id: 'ws_2' },
    { type: 'action', label: 'openPage', detail: 'https://vitest.dev', id: 'ws_3' },
    { type: 'action', label: 'findInPage', detail: 'pool', id: 'ws_4' },
    { type: 'action', label: 'webSearch', id: 'ws_5' },
  ])
  await session.dispose()
})

/** A collab call item, with the field names and spellings of the app-server protocol (codex-cli 0.179.0). */
const collab = (done: boolean, fields: Record<string, unknown>) =>
  item(!done, { type: 'collabAgentToolCall', senderThreadId: 'thread-1', status: done ? 'completed' : 'inProgress', ...fields })

/** The events of one turn, the conversation itself left out. */
async function toolEvents(turn: Message[]): Promise<DriverEvent[]> {
  const events: DriverEvent[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn: [...turn, item(false, { type: 'agentMessage', id: 'msg_1', text: 'Done', phase: 'final_answer' }), completed('completed')] }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  return events.filter(e => e.type === 'action' || e.type === 'output' || e.type === 'subagent')
}

test('the agents a Codex collab call started are sub agents of the session, each said once with what it was asked, until its own turn is over', async () => {
  const two = { id: 'collab-1', tool: 'spawnAgent', receiverThreadIds: ['agent-1', 'agent-2'], prompt: 'Review the patch and report back.', model: 'gpt-5.6-terra', agentsStates: { 'agent-1': { status: 'running' }, 'agent-2': { status: 'pendingInit' } } }
  const waiting = { id: 'collab-2', tool: 'wait', receiverThreadIds: ['agent-1'], prompt: null, model: null, agentsStates: { 'agent-1': { status: 'completed', message: 'Fine.' } } }
  const over = (threadId: string) => note('turn/completed', { threadId, turn: { id: `turn-of-${threadId}`, items: [], status: 'completed', error: null } })
  const said = { type: 'subagent', model: 'gpt-5.6-terra', prompt: 'Review the patch and report back.' }
  assert.deepEqual(await toolEvents([collab(false, { ...two, receiverThreadIds: [], agentsStates: {} }), collab(true, two), collab(false, waiting), over('agent-1'), collab(true, waiting), over('agent-2')]), [
    { ...said, id: 'agent-1', status: 'working' },
    { ...said, id: 'agent-2', status: 'working' },
    // A wait on one is no agent of its own: its own thread says when it is over.
    { ...said, id: 'agent-1', status: 'ended' },
    { ...said, id: 'agent-2', status: 'ended' },
  ])
})

test('a Codex collab call that started no agent reads as failed, and a malformed one says nothing', async () => {
  const none = { id: 'collab-3', tool: 'spawnAgent', status: 'failed', receiverThreadIds: [], prompt: 'Review.', agentsStates: {} }
  const nonsense = { id: 'collab-4', tool: 'spawnAgent', receiverThreadIds: 'nonsense', agentsStates: 'nonsense', prompt: 42, model: null }
  assert.deepEqual(await toolEvents([collab(true, none), collab(true, nonsense)]), [{ type: 'subagent', id: 'collab-3', status: 'failed', prompt: 'Review.' }])
})

test('an image Codex viewed is a call on its file, which gave the agent the file: the log keeps it', async () => {
  const events: DriverEvent[] = []
  const turn = [
    item(true, { type: 'imageView', id: 'view-1', path: '/ws/chart.png' }),
    item(false, { type: 'imageView', id: 'view-1', path: '/ws/chart.png' }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'Done', phase: 'final_answer' }),
    completed('completed'),
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  assert.deepEqual(events.filter(e => e.type === 'action' || e.type === 'output'), [
    { type: 'action', label: 'imageView', detail: '/ws/chart.png', id: 'view-1' },
    { type: 'output', id: 'view-1', text: '', seen: [{ path: '/ws/chart.png' }] },
  ])
})

test('a Codex command that finished says what it printed and its exit code, for the id of its call', async () => {
  const events: DriverEvent[] = []
  const command = (id: string, done: Record<string, unknown> | undefined) => item(done === undefined, { type: 'commandExecution', id, command: '/bin/zsh -lc "pnpm test\n  --run"', ...done })
  const turn = [
    command('exec-1', undefined),
    command('exec-1', { status: 'completed', aggregatedOutput: '12 passed\n', exitCode: 0 }),
    command('exec-2', undefined),
    command('exec-2', { status: 'failed', aggregatedOutput: '', exitCode: 1 }),
    // Nothing printed and no failure: nothing to say.
    command('exec-3', { status: 'completed', aggregatedOutput: '', exitCode: 0 }),
    // One the person or the sandbox did not allow never ran.
    command('exec-4', { status: 'declined', aggregatedOutput: null, exitCode: null }),
    // A tool that is no command and changed no file reports no output.
    item(false, { type: 'mcpToolCall', id: 'mcp_1', server: 's', tool: 't', status: 'completed' }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'Done', phase: 'final_answer' }),
    completed('completed'),
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  assert.deepEqual(events.filter(e => e.type === 'action' || e.type === 'output'), [
    // A command of two lines: the one line, and the command as it was given.
    { type: 'action', label: 'commandExecution', detail: 'pnpm test --run', whole: 'pnpm test\n  --run', id: 'exec-1' },
    { type: 'output', id: 'exec-1', text: '12 passed', exitCode: 0 },
    { type: 'action', label: 'commandExecution', detail: 'pnpm test --run', whole: 'pnpm test\n  --run', id: 'exec-2' },
    { type: 'output', id: 'exec-2', text: '', failed: true, exitCode: 1 },
    { type: 'output', id: 'exec-4', text: '', failed: true },
  ])
})

test('a Codex command is said as the agent wrote it, however Codex quoted it for the shell', async () => {
  const commands = ['/bin/bash -lc pwd', "/bin/bash -lc 'git status'", `/bin/zsh -lc "grep \\"a b\\" \\$HOME"`, `bash -lc "it's "'$HOME'`, 'node build.mjs', "/bin/bash -lc 'ls' extra"]
  const events = await toolEvents(commands.map((command, i) => item(true, { type: 'commandExecution', id: `exec-${i}`, command, status: 'inProgress' })))
  assert.deepEqual(events.map(e => e.type === 'action' && e.detail), ['pwd', 'git status', 'grep "a b" $HOME', "it's $HOME", 'node build.mjs', "/bin/bash -lc 'ls' extra"])
})

test('what an MCP tool gave Codex is said: its words and its images, or why it failed', async () => {
  const mcp = (id: string, fields: Record<string, unknown>) => item(false, { type: 'mcpToolCall', id, server: 'chrome', tool: 'shot', ...fields })
  assert.deepEqual(
    await toolEvents([
      mcp('mcp-1', { status: 'completed', result: { content: [{ type: 'text', text: 'Took it.' }, { type: 'image', data: 'aGk=', mimeType: 'image/png' }] }, error: null }),
      mcp('mcp-2', { status: 'failed', result: null, error: { message: 'No page is open.' } }),
      mcp('mcp-3', { status: 'failed', result: null, error: null }),
    ]),
    [
      { type: 'output', id: 'mcp-1', text: 'Took it.', seen: [{ mediaType: 'image/png', data: 'aGk=' }] },
      { type: 'output', id: 'mcp-2', text: 'No page is open.', failed: true },
      { type: 'output', id: 'mcp-3', text: '', failed: true },
    ],
  )
})

test('a picture Codex made is shown, from where Codex saved it', async () => {
  const made = (id: string, fields: Record<string, unknown>) => [item(true, { type: 'imageGeneration', id, status: 'in_progress', result: '' }), item(false, { type: 'imageGeneration', id, result: '', ...fields })]
  assert.deepEqual(await toolEvents([...made('ig-1', { status: 'completed', savedPath: '/ws/cat.png' }), ...made('ig-2', { status: 'failed' })]), [
    { type: 'action', label: 'imageGeneration', id: 'ig-1' },
    { type: 'output', id: 'ig-1', text: '', seen: [{ path: '/ws/cat.png' }] },
    { type: 'action', label: 'imageGeneration', id: 'ig-2' },
    { type: 'output', id: 'ig-2', text: '', failed: true },
  ])
})

/** The notices of one turn. */
async function notices(turn: Message[]): Promise<string[]> {
  const events: DriverEvent[] = []
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn: [...turn, completed('completed')] }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go')
  return events.flatMap(e => (e.type === 'notice' ? [e.message] : []))
}

test('Codex trying again by itself is said once it did a few times, or waits for the network, and once until it works again', async () => {
  const retry = (message: string, additionalDetails: string | null = null, willRetry = true) => note('error', { threadId: 'thread-1', turnId: 'turn-1', willRetry, error: { message, additionalDetails, codexErrorInfo: null } })
  const lost = 'Codex lost its connection and is retrying: '
  assert.deepEqual(await notices([retry('Reconnecting... 1/5'), retry('Reconnecting... 2/5'), retry('It failed.', null, false)]), [])
  assert.deepEqual(await notices([1, 2, 3, 4, 5].map(n => retry(`Reconnecting... ${n}/5`, 'stream disconnected before completion'))), [`${lost}stream disconnected before completion`])
  const waits = retry('Reconnecting... waiting for network')
  assert.deepEqual(await notices([waits, waits, item(true, { type: 'reasoning', id: 'rs_1' }), waits]), Array(2).fill(`${lost}Reconnecting... waiting for network`))
})

test('Codex waiting for a busy service, minutes maybe, is said at once', async () => {
  const busy = (codexErrorInfo: unknown) => note('error', { threadId: 'thread-1', turnId: 'turn-1', willRetry: true, error: { message: 'Reconnecting... 1/5', additionalDetails: 'Our servers are overloaded', codexErrorInfo } })
  for (const info of ['serverOverloaded', { responseStreamDisconnected: { httpStatusCode: 429 } }]) {
    assert.deepEqual(await notices([busy(info), busy(info)]), ["Codex's service is busy, so Codex is waiting to retry: Our servers are overloaded"])
  }
  assert.deepEqual(await notices([busy({ responseStreamDisconnected: { httpStatusCode: null } })]), [])
})

test("a thought of Codex's has no empty comment at its end, and one that is only that is none", async () => {
  const events: DriverEvent[] = []
  const thought = (id: string, summary: string[]) => item(false, { type: 'reasoning', id, summary, content: [] })
  const turn = [thought('rs_1', ['**Checking tests**\n\n<!-- -->']), thought('rs_2', ['<!-- -->']), completed('completed')]
  await (await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })).prompt('go')
  assert.deepEqual(events.flatMap(e => (e.type === 'thought' ? [e.text] : [])), ['**Checking tests**'])
})

test("a message one of the person's own hooks stopped is said, with the hook's words; a hook that let it through is not", async () => {
  const hook = (fields: Record<string, unknown>) => note('hook/completed', { threadId: 'thread-1', turnId: 'turn-1', run: { id: 'h1', eventName: 'userPromptSubmit', status: 'completed', entries: [], ...fields } })
  assert.deepEqual(await notices([hook({}), hook({ eventName: 'preToolUse', status: 'blocked' })]), [])
  assert.deepEqual(await notices([hook({ status: 'blocked', entries: [{ kind: 'warning', text: 'slow' }, { kind: 'feedback', text: 'No secrets\nin a message.' }] })]), ["A hook in your Codex settings blocked this message, so Codex did not read it: No secrets in a message."])
  assert.deepEqual(await notices([hook({ status: 'stopped' })]), ["A hook in your Codex settings blocked this message, so Codex did not read it"])
})

test('an empty message after the answer does not take its place', async () => {
  const turn = [item(false, { type: 'agentMessage', id: 'msg_1', text: 'The answer', phase: 'final_answer' }), item(false, { type: 'agentMessage', id: 'msg_2', text: '', phase: 'final_answer' }), completed('completed')]
  assert.equal((await (await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws' })).prompt('go')).text, 'The answer')
})

test('a conversation open in another Codex says so, and what to do', async () => {
  const refuse = { method: 'thread/resume', message: 'thread thread-9 already has an active writer' }
  const session = await new CodexDriver({ spawn: fakeAppServer({ refuse }) }).start({ cwd: '/ws', resumeAgentProviderSessionId: 'thread-9' })
  await assert.rejects(session.prompt('go', { resume: true }), /open in another Codex.*Close it there, then send your message again\./)
})

test('a ready prompt opens the conversation at once and starts the turn only when its words are sent', async () => {
  const messages: Record<string, unknown>[][] = []
  let seen: Seen | undefined
  const spawn: SpawnLike = (command, args, opts) => {
    const proc = fakeAppServer({}, s => (seen = s))(command, args, opts)
    // What the server has read so far, looked at while the prompt still waits.
    const stdin = proc.stdin!
    const read: Record<string, unknown>[] = []
    messages.push(read)
    const write = stdin.write.bind(stdin)
    stdin.write = ((chunk: string, ...rest: never[]) => {
      for (const line of String(chunk).split('\n').filter(Boolean)) read.push(JSON.parse(line) as Record<string, unknown>)
      return write(chunk, ...rest)
    }) as typeof stdin.write
    return proc
  }
  const session = await new CodexDriver({ spawn }).start({ cwd: '/empty', system: 'You name coding sessions.', noTools: true })
  const ready = session.ready!({ model: 'gpt-5.6-luna' })
  for (let i = 0; i < 20 && !messages[0]?.some(m => m['method'] === 'thread/start'); i++) await new Promise(resolve => setTimeout(resolve, 5))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(
    messages[0]!.map(m => m['method']),
    ['initialize', 'initialized', 'thread/start'],
    'the conversation is open, and no turn is started without words',
  )
  assert.equal(ready.waiting, true)
  const turn = await ready.prompt('Name this: fix the flaky login test')
  assert.equal(turn.text, 'Created hello.txt')
  assert.deepEqual(requests(seen!).at(-1), { method: 'turn/start', params: { threadId: 'thread-1', input: [{ type: 'text', text: 'Name this: fix the flaky login test', text_elements: [] }] } })
  const opened = requests(seen!).find(r => r.method === 'thread/start')!.params as { developerInstructions?: string; ephemeral?: boolean }
  assert.equal(opened.developerInstructions, 'You name coding sessions.')
  assert.equal(opened.ephemeral, true, 'nobody goes back to it, so Codex saves no session file')
})

// The request codex-cli 0.166.0 sends when its agent calls request_user_input
// (`features.default_mode_request_user_input`), as read off a real turn on gpt-6-sol.
const ASKED = {
  threadId: 'thread-1',
  turnId: 'turn-1',
  itemId: 'call_d298',
  questions: [
    {
      id: 'background_colour',
      header: 'Background',
      question: 'Which light colour would you like for the background of index.html?',
      isOther: true,
      isSecret: false,
      options: [
        { label: 'Light cream (Recommended)', description: 'A warm, pale cream background.' },
        { label: 'Light blue', description: 'A soft, pale blue background.' },
      ],
    },
  ],
  isBlocking: false,
  autoResolutionMs: null,
}
const QUESTION = {
  title: 'Which light colour would you like for the background of index.html?',
  header: 'Background',
  options: [
    { id: 'opt:0', label: 'Light cream', detail: 'A warm, pale cream background.' },
    { id: 'opt:1', label: 'Light blue', detail: 'A soft, pale blue background.' },
  ],
  recommended: 'opt:0',
}

test('the agent’s request_user_input is the turn’s question: the turn is stopped on it, over and not failed, the question said once', async () => {
  let seen: Seen | undefined
  const events: DriverEvent[] = []
  const turn: unknown[] = [
    note('turn/started', { threadId: 'thread-1', turn: { id: 'turn-1', items: [], status: 'inProgress' } }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'I’ll ask which colour you want first.', phase: 'commentary' }),
    { method: 'item/tool/requestUserInput', id: 0, params: ASKED },
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn, interrupted: [completed('interrupted')] }, s => (seen = s)) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  const result = await session.prompt('Make the background light; ask me the colour first.')
  assert.deepEqual(result.question, QUESTION)
  assert.equal(result.text, 'I’ll ask which colour you want first.')
  assert.deepEqual(events.filter(e => e.type === 'question'), [{ type: 'question', question: QUESTION }])
  assert.ok(!events.some(e => e.type === 'error'))
  // Stopped as the person would stop it, and the request itself left for the stop to settle.
  assert.deepEqual(requests(seen!).at(-1), { method: 'turn/interrupt', params: { threadId: 'thread-1', turnId: 'turn-1' } })
  assert.ok(!seen!.messages.some(m => m['id'] === 0), 'the question is not answered: the person answers it in the chat')
})

test('a question no card can ask, a secret or one with nothing to pick, is refused as every other request is, and the turn goes on', async () => {
  for (const question of [{ ...ASKED.questions[0], isSecret: true }, { ...ASKED.questions[0], options: null }]) {
    let seen: Seen | undefined
    const turn: unknown[] = [{ method: 'item/tool/requestUserInput', id: 7, params: { ...ASKED, questions: [question] } }, ...REAL_TURN]
    const session = await new CodexDriver({ spawn: fakeAppServer({ turn }, s => (seen = s)) }).start({ cwd: '/ws' })
    const result = await session.prompt('go')
    assert.equal(result.question, undefined)
    assert.equal(result.text, 'Created hello.txt')
    assert.deepEqual(seen!.messages.find(m => m['id'] === 7), { id: 7, error: { code: -32601, message: 'agent-driver answers no requests' } })
  }
})

test('a turn interrupted with no question of the agent’s still fails', async () => {
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn: [completed('interrupted')] }) }).start({ cwd: '/ws' })
  await assert.rejects(session.prompt('go'), /interrupted/)
})

test('a question is read off request_user_input’s params: every one, its descriptions the details', () => {
  assert.deepEqual(codexQuestion(ASKED), QUESTION)
  const second = { ...ASKED.questions[0], question: 'And then?' }
  assert.deepEqual(codexQuestion({ ...ASKED, questions: [ASKED.questions[0], second] }), { ...QUESTION, next: [{ ...QUESTION, title: 'And then?' }] })
  assert.equal(codexQuestion({ ...ASKED, questions: [ASKED.questions[0], { ...second, isSecret: true }] }), undefined, 'a secret asked with it refuses the whole request')
  assert.equal(codexQuestion({ ...ASKED, questions: [] }), undefined)
  assert.equal(codexQuestion(undefined), undefined)
})

test('the parser itself says a turn stopped on the agent’s question did not fail', () => {
  const parser = new CodexAppServerParser({ text: 'go', cwd: '/ws', sandbox: 'workspace-write' })
  const written: string[] = []
  parser.converse({ write: line => void written.push(line), end: () => {} })
  parser.push(JSON.stringify({ method: 'item/tool/requestUserInput', id: 0, params: ASKED }))
  parser.push(JSON.stringify(completed('interrupted')))
  assert.equal(parser.failure(), undefined)
  assert.deepEqual(parser.result().question, QUESTION)
})

// The message codex-cli 0.177.4 says when its agent calls request_user_input_async, as read off a real
// turn on gpt-6.3-astra (#2825), cut to two questions: Codex answered the call `{"accepted":true}` at
// once, and the agent went on with its own picks.
const ASKED_ASYNC = {
  type: 'agentMessage',
  id: 'call_297a',
  text: 'Should Plot Twist have its own look or borrow from an existing design in this project?\n- Give Plot Twist its own look (Recommended)\n- Borrow from Bean There\n\nWhat should the simple landing page help readers do first?\n- Find the shop and plan a visit (Recommended)\n- Browse the booksellers’ picks',
  phase: 'final_answer',
  delivery: 'async',
  questions: [
    { title: 'Should Plot Twist have its own look or borrow from an existing design in this project?', options: ['Give Plot Twist its own look (Recommended)', 'Borrow from Bean There'] },
    { title: 'What should the simple landing page help readers do first?', options: ['Find the shop and plan a visit (Recommended)', 'Browse the booksellers’ picks'] },
  ],
}
const ASYNC_QUESTION = {
  title: 'Should Plot Twist have its own look or borrow from an existing design in this project?',
  options: [
    { id: 'opt:0', label: 'Give Plot Twist its own look' },
    { id: 'opt:1', label: 'Borrow from Bean There' },
  ],
  recommended: 'opt:0',
  next: [
    {
      title: 'What should the simple landing page help readers do first?',
      options: [
        { id: 'opt:0', label: 'Find the shop and plan a visit' },
        { id: 'opt:1', label: 'Browse the booksellers’ picks' },
      ],
      recommended: 'opt:0',
    },
  ],
}

test('the agent’s request_user_input_async is the turn’s question too: the turn is stopped on it, over and not failed, its questions on the card and not said as a message', async () => {
  let seen: Seen | undefined
  const events: DriverEvent[] = []
  const turn: unknown[] = [
    note('turn/started', { threadId: 'thread-1', turn: { id: 'turn-1', items: [], status: 'inProgress' } }),
    item(false, { type: 'agentMessage', id: 'msg_1', text: 'I’ll use the ask skill to group those choices together.', phase: 'commentary' }),
    item(true, ASKED_ASYNC),
    item(false, ASKED_ASYNC),
  ]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn, interrupted: [completed('interrupted')] }, s => (seen = s)) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  const result = await session.prompt('Design a simple landing page for a small bookshop called Plot Twist')
  assert.deepEqual(result.question, ASYNC_QUESTION)
  assert.equal(result.text, 'I’ll use the ask skill to group those choices together.')
  assert.deepEqual(events.filter(e => e.type === 'question'), [{ type: 'question', question: ASYNC_QUESTION }])
  assert.deepEqual(events.filter(e => e.type === 'text'), [{ type: 'text', text: 'I’ll use the ask skill to group those choices together.' }], 'the questions written out are the card’s, not a message')
  assert.ok(!events.some(e => e.type === 'error'))
  assert.deepEqual(requests(seen!).at(-1), { method: 'turn/interrupt', params: { threadId: 'thread-1', turnId: 'turn-1' } })
})

test('an async question only words answer is no card’s: it stays the agent’s message, and the turn goes on', async () => {
  const events: DriverEvent[] = []
  const asked = { ...ASKED_ASYNC, text: 'What is the shop’s address?', questions: [{ title: 'What is the shop’s address?', options: null }] }
  const turn: unknown[] = [REAL_TURN[0], item(false, asked), ...REAL_TURN.slice(1)]
  const session = await new CodexDriver({ spawn: fakeAppServer({ turn }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  const result = await session.prompt('go')
  assert.equal(result.question, undefined)
  assert.equal(result.text, 'Created hello.txt')
  assert.ok(events.some(e => e.type === 'text' && e.text === 'What is the shop’s address?'))
})

test('the turn is stopped once, on the first async question: one asked before the stop lands is said as the agent’s message', () => {
  const { parser, written } = talkedParser()
  parser.push(JSON.stringify(item(false, ASKED_ASYNC)))
  const second = { ...ASKED_ASYNC, id: 'call_2', text: 'And the opening hours?\n- 9 to 5', questions: [{ title: 'And the opening hours?', options: ['9 to 5'] }] }
  assert.deepEqual(parser.push(JSON.stringify(item(false, second))), [{ type: 'text', text: 'And the opening hours?\n- 9 to 5' }])
  assert.equal(written.filter(m => m['method'] === 'turn/interrupt').length, 1)
  parser.push(JSON.stringify(completed('interrupted')))
  assert.equal(parser.failure(), undefined)
  assert.deepEqual(parser.result().question, ASYNC_QUESTION)
})

test('an async question is read off the agent message’s questions: every one, the option marked recommended, else the first', () => {
  assert.deepEqual(codexAsyncQuestion(ASKED_ASYNC.questions), ASYNC_QUESTION)
  const colours = (options: string[]) => codexAsyncQuestion([{ title: 'Which colour?', options }])
  const asked = { title: 'Which colour?', options: [{ id: 'opt:0', label: 'Cream' }, { id: 'opt:1', label: 'Blue' }] }
  assert.deepEqual(colours(['Cream', 'Blue (Recommended)']), { ...asked, recommended: 'opt:1' })
  assert.deepEqual(colours(['Cream', 'Blue']), { ...asked, recommended: 'opt:0' }, 'the tool puts the one it recommends first')
  assert.equal(codexAsyncQuestion([ASKED_ASYNC.questions[0], { title: 'And the address?' }]), undefined, 'one only words answer: none is put on a card')
  assert.equal(codexAsyncQuestion([]), undefined)
  assert.equal(codexAsyncQuestion(null), undefined, 'a message that asks nothing')
})

/** A parser talked to as Codex's app-server would: what it wrote, and a way to answer it. */
function talkedParser() {
  const parser = new CodexAppServerParser({ text: 'go', cwd: '/ws', sandbox: 'workspace-write' })
  const written: Record<string, unknown>[] = []
  parser.converse({ write: line => void written.push(JSON.parse(line) as Record<string, unknown>), end: () => {} })
  const answer = (result: Record<string, unknown>) => parser.push(JSON.stringify({ id: written.at(-1)!['id'], result }))
  answer({})
  answer({ thread: { id: 'thread-1' } })
  answer({ turn: { id: 'turn-1' } })
  // The agent reads a message handed over: Codex says it on the thread, by the id it was handed over with.
  const read = (clientId: string) => parser.push(JSON.stringify(item(false, { type: 'userMessage', id: 'u2', clientId, content: [] })))
  return { parser, written, answer, read }
}

test('a message handed over mid-turn is turn/steer on the turn under way, and has landed once the agent read it, not once Codex took it, the sentence after it named apart', () => {
  const { parser, written, answer, read } = talkedParser()
  assert.equal(parser.steer({ id: 'm1', text: 'Also the README.', words: 'Also the README.\n\nCommit your work.', added: 'Commit your work.' }), true)
  assert.deepEqual(written.at(-1), { id: written.at(-1)!['id'], method: 'turn/steer', params: { threadId: 'thread-1', expectedTurnId: 'turn-1', clientUserMessageId: 'm1', input: [{ type: 'text', text: 'Also the README.\n\nCommit your work.', text_elements: [] }] } })
  assert.deepEqual(answer({}), [], 'taken: a turn interrupted now drops it')
  assert.deepEqual(read('another'), [])
  assert.deepEqual(read('m1'), [{ type: 'steered', text: 'Also the README.', id: 'm1', added: 'Commit your work.' }])
  assert.deepEqual(read('m1'), [], 'said once')
})

test('Codex is asked for its skills once its conversation opened, and says them, once the agent is at work, with the instruction files and the MCP servers it named, each with what the agent read of its instructions; the skills left out when it refuses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-loaded-'))
  const conversation = join(dir, 'rollout.jsonl')
  const state = (full: boolean, tools: Record<string, string | null>) => appendFileSync(conversation, JSON.stringify({ type: 'world_state', payload: { full, state: { tools } } }) + '\n')
  const result = { data: [{ cwd: '/ws', skills: [{ name: 'deploy', description: 'Deploy the shop.', path: '/ws/.agents/skills/deploy/SKILL.md', enabled: true }, { name: 'off', description: 'Switched off.', enabled: false }] }] }
  const opened = (reply: (id: unknown) => object) => {
    const written: Record<string, unknown>[] = []
    const told: Loaded[] = []
    const parser = new CodexAppServerParser({ text: 'go', cwd: '/ws', sandbox: 'workspace-write', sayLoaded: loaded => (told.push(loaded), { type: 'loaded', given: [] }) })
    parser.converse({ write: line => void written.push(JSON.parse(line) as Record<string, unknown>), end: () => {} })
    const idOf = (method: string) => written.find(m => m['method'] === method)!['id']
    parser.push(JSON.stringify({ id: idOf('initialize'), result: {} }))
    parser.push(JSON.stringify({ id: idOf('thread/start'), result: { thread: { id: 'thread-1', path: conversation }, instructionSources: ['/ws/AGENTS.md'] } }))
    assert.deepEqual(written.find(m => m['method'] === 'skills/list')!['params'], { cwds: ['/ws'] })
    const server = (name: string, status: string, more: object = {}) => parser.push(JSON.stringify({ method: 'mcpServer/startupStatus/updated', params: { threadId: 'thread-1', name, status, error: null, failureReason: null, ...more } }))
    for (const name of ['docs', 'db', 'linear', 'slow-one']) server(name, 'starting')
    server('docs', 'ready')
    server('db', 'failed', { error: 'No such file or directory' })
    server('linear', 'failed', { failureReason: 'reauthenticationRequired' })
    server('theirs', 'ready', { threadId: 'a-subagents' })
    assert.deepEqual(parser.push(JSON.stringify(reply(idOf('skills/list')))), [], 'the agent not at work yet: what it read is not written down')
    const said = (line: Message) => {
      const events = parser.push(JSON.stringify(line)).filter(e => e.type === 'loaded')
      const loaded = told.splice(0)
      assert.equal(events.length, loaded.length)
      return loaded
    }
    writeFileSync(conversation, 'not JSON, world_state\n')
    state(true, { goals: 'Tools in the goals namespace.', mcp__old_one: 'Gone.', mcp__docs: 'Search first.' })
    const atWork = said(item(true, { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'go' }] }))
    assert.deepEqual(said(item(true, { type: 'agentMessage', id: 'msg_1', text: '' })), [], 'once')
    state(false, { mcp__slow_one: 'Slow to start.' })
    const atEnd = said(completed('completed'))
    assert.equal(parser.failure(), undefined, 'a refusal is not the turn’s failure')
    return { atWork, atEnd }
  }
  const servers = [{ name: 'docs', instructions: 'Search first.' }, { name: 'db', without: 'connection' }, { name: 'linear', without: 'login' }, { name: 'slow-one' }]
  const withSlow = servers.map(server => (server.name === 'slow-one' ? { ...server, instructions: 'Slow to start.' } : server))
  const loaded = { files: ['/ws/AGENTS.md'], servers, skills: [{ name: 'deploy', description: 'Deploy the shop.', path: '/ws/.agents/skills/deploy/SKILL.md' }] }
  assert.deepEqual(opened(id => ({ id, result })), { atWork: [loaded], atEnd: [{ ...loaded, servers: withSlow }] }, 'again as the turn ends, with a server that started meanwhile')
  assert.deepEqual(opened(id => ({ id, error: { code: -32601, message: 'no such method' } })).atWork, [{ ...loaded, skills: [] }])
  assert.equal(talkedParser().written.some(m => m['method'] === 'skills/list'), false, 'not asked when nothing is to be said of it')
  rmSync(dir, { recursive: true, force: true })
})

test('a steer Codex refuses (its turn ended meanwhile) is not the turn’s failure: the message waits for the turn’s end', () => {
  const { parser, written } = talkedParser()
  parser.steer({ id: 'm1', text: 'x', words: 'x' })
  assert.deepEqual(parser.push(JSON.stringify({ id: written.at(-1)!['id'], error: { message: 'no active turn' } })), [])
  parser.push(JSON.stringify({ method: 'turn/completed', params: { turn: { status: 'completed' } } }))
  assert.equal(parser.failure(), undefined)
  // Over, it takes no message and no stop.
  assert.equal(parser.steer({ id: 'm2', text: 'y', words: 'y' }), false)
  assert.equal(parser.stop(), false)
})

test('the person’s Stop is turn/interrupt, and the interrupted turn is stopped, not failed', () => {
  const { parser, written } = talkedParser()
  assert.equal(parser.stop(), true)
  assert.deepEqual(written.at(-1), { id: written.at(-1)!['id'], method: 'turn/interrupt', params: { threadId: 'thread-1', turnId: 'turn-1' } })
  parser.push(JSON.stringify({ method: 'turn/completed', params: { turn: { status: 'interrupted' } } }))
  assert.equal(parser.failure(), undefined)
  assert.equal(parser.result().stopped, true)
})

test('a Stop Codex refuses (it is too busy, its turn did not begin yet) stops the turn all the same', () => {
  const { parser, written } = talkedParser()
  parser.stop()
  parser.push(JSON.stringify({ id: written.at(-1)!['id'], error: { code: -32600, message: 'no active turn to interrupt' } }))
  assert.equal(parser.failure(), undefined)
  assert.equal(parser.result().stopped, true)
})

test('a Stop before Codex said its turn cannot be asked: the process is ended instead', () => {
  const parser = new CodexAppServerParser({ text: 'go', cwd: '/ws', sandbox: 'workspace-write' })
  parser.converse({ write: () => {}, end: () => {} })
  assert.equal(parser.stop(), false)
})
