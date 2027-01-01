import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { constants, getPriority } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { worktreePath } from '../folder/own-folder.js'
import { DISTRIBUTION_ENV } from '@openagt/plugins'
import { restartedPrompt } from '../log/go-on.js'
import { appendInbox, takeInbox, isPidAlive } from '@openagt/agent-driver'
import { findSession } from '../record-store.js'
import { inboxPath } from './live-card.js'
import { lockHolder, sessionLinePath, sessionsAlive, waitingPath } from './session-lock.js'
import { pauseSessions, resumePaused } from './restart.js'
import { spawnSession } from './runner.js'
import { removeRepo, testRepo } from './test-repo.js'

// An OpenAgent restart (#2452), with real processes: each session is this package's own `agent-runner`,
// spawned detached as the dashboard spawns it, its agent a stand-in CLI of the test's (a script that
// talks JSON lines) driven through the real process handling (`coding-agent-turn.ts`). The pause is the
// real signal to the session's process; the resume a real process of its own. Only the coding agent is
// a stand-in: no test runs a real one.

/**
 * The stand-in agent's CLI: told `[slow]`, it says it works and waits to be interrupted; told
 * `[background]`, it idles on a command in the background, as Claude Code does: asked to stop that
 * command's task, it ends it, and its stdin closed, it exits; told `[fail]`, it says it works, then
 * exits with an error once the file `fail` is there. Else it answers at once.
 */
const STAND_IN_CLI = `
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
const dir = process.env.STAND_IN_DIR
const say = line => process.stdout.write(JSON.stringify(line) + '\\n')
let working = false
let background
createInterface({ input: process.stdin }).on('line', raw => {
  const line = JSON.parse(raw)
  if (line.type === 'prompt') {
    appendFileSync(dir + '/prompts.jsonl', JSON.stringify(line.text) + '\\n')
    if (line.text.includes('[background]')) {
      // A command in the background, in the agent's process group, as a coding agent's are.
      background = spawn('sleep', ['300'], { stdio: 'ignore' })
      writeFileSync(dir + '/background.pid', String(background.pid))
      say({ type: 'idle', command: 'sleep 300' })
    } else if (line.text.includes('[fail]')) {
      say({ type: 'coding-agent-session' })
      setInterval(() => existsSync(dir + '/fail') && process.exit(1), 20)
    } else if (line.text.includes('[slow]')) {
      working = true
      say({ type: 'text', text: 'working on it' })
    } else {
      say({ type: 'text', text: 'done: ' + line.text.slice(0, 1000) })
      say({ type: 'result' })
      process.exit(0)
    }
  } else if (line.type === 'interrupt' && working) {
    say({ type: 'stopped' })
    process.exit(0)
  } else if (line.type === 'stop_task') {
    background?.kill()
  }
}).on('close', () => process.exit(0))
`

/** The session's distribution: sessions as built, and the stand-in agent, its driver on agent-driver's real process handling. */
function distribution(): string {
  const at = (specifier: string): string => JSON.stringify(import.meta.resolve(specifier))
  const built = (path: string): string => JSON.stringify(new URL(`../../dist/${path}`, import.meta.url).href)
  return `
import { sessionsWith } from ${built('engine/module.js')}
import { attachLog, finishTurn, makeEmit, runCodingAgentTurn } from ${at('@openagt/agent-driver')}
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const cli = process.env.STAND_IN_DIR + '/agent.mjs'

// As Claude Code's parser does: a stop of an agent idle on a command in the background stops that
// command and ends the turn there, stdin closed; the command is what the turn cut off.
class Parser {
  // Told \`[fail]\`, it has the inbox read while it works, and takes no message of it mid-turn: held for the turn's end.
  constructor(prompt) { this.prompt = prompt; this.text = ''; this.stoppedTurn = false; this.idleOn = undefined; if (prompt.includes('[fail]')) this.steer = () => false }
  converse(io) { this.io = io; io.write(JSON.stringify({ type: 'prompt', text: this.prompt })) }
  push(raw) {
    const line = JSON.parse(raw)
    if (line.type === 'text') { this.text = line.text; return [{ type: 'text', text: line.text }] }
    if (line.type === 'coding-agent-session') return [{ type: 'coding-agent-session', codingAgentSessionId: 'stand-in-1' }]
    if (line.type === 'stopped') this.stoppedTurn = true
    if (line.type === 'idle') this.idleOn = line.command
    return []
  }
  running() { return this.idleOn !== undefined ? [this.idleOn] : [] }
  result() { return { text: this.text, codingAgentSessionId: 'stand-in-1', ...(this.stoppedTurn ? { stopped: true } : {}) } }
  stop() {
    if (this.idleOn === undefined) {
      this.io.write(JSON.stringify({ type: 'interrupt' }))
      return true
    }
    this.stoppedTurn = true
    this.io.write(JSON.stringify({ type: 'stop_task' }))
    this.io.end()
    return true
  }
}

class Session {
  constructor(opts) {
    const attached = attachLog(opts)
    this.opts = attached.opts
    if (attached.log) this.log = attached.log
    this.id = 'stand-in-1'
    this.cwd = opts.cwd
  }
  async prompt(text, opts = {}) {
    appendFileSync(process.env.STAND_IN_DIR + '/resumed.jsonl', JSON.stringify(opts.resume === true) + '\\n')
    const emit = makeEmit(this.opts.onEvent, 'stand-in')
    const turn = await runCodingAgentTurn({
      bin: process.execPath, args: [cli], cwd: this.cwd, env: process.env, prompt: text, spawn, emit,
      signals: this.opts.signal ? [this.opts.signal] : [], parser: new Parser(text), driver: 'stand-in',
      ...(this.opts.stop ? { stop: this.opts.stop } : {}), ...(opts.inbox ? { inbox: opts.inbox } : {}),
    })
    return finishTurn(this, turn, opts, emit)
  }
  async dispose() {}
}

const agent = { id: 'stand-in', label: 'Stand-in', ready: async () => ({ problems: [], warnings: [] }), driver: () => ({ id: 'stand-in', start: async opts => new Session(opts) }) }

export default [
  { module: sessionsWith({ agents: [agent] }) },
]
`
}

/** Wait until `ready` says so, or fail after `ms`. */
async function until(what: string, ready: () => Promise<boolean>, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await ready())) {
    if (Date.now() > deadline) assert.fail(`waited ${ms / 1000} s for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

/** A project, the stand-in's files, and the distribution handed down to the sessions' processes. */
async function setUp(): Promise<{ repo: string; dir: string; prompts: () => Promise<string[]>; done: () => Promise<void> }> {
  const repo = await testRepo()
  const dir = join(repo, '..')
  await writeFile(join(dir, 'agent.mjs'), STAND_IN_CLI)
  await writeFile(join(dir, 'distribution.mjs'), distribution())
  const before = { distribution: process.env[DISTRIBUTION_ENV], name: process.env['OPENAGENT_NAME_SESSION'] }
  process.env[DISTRIBUTION_ENV] = join(dir, 'distribution.mjs')
  process.env['STAND_IN_DIR'] = dir
  // A session is named by its agent as it starts: not this one's.
  process.env['OPENAGENT_NAME_SESSION'] = '0'
  return {
    repo,
    dir,
    prompts: async () => (await readFile(join(dir, 'prompts.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line) as string),
    done: async () => {
      if (before.distribution === undefined) delete process.env[DISTRIBUTION_ENV]
      else process.env[DISTRIBUTION_ENV] = before.distribution
      if (before.name === undefined) delete process.env['OPENAGENT_NAME_SESSION']
      else process.env['OPENAGENT_NAME_SESSION'] = before.name
      await removeRepo(repo)
    },
  }
}

const PAUSE = { waitMs: 30_000, everyMs: 50 }

test('a session at work pauses for a restart, keeps its checkout and what its agent had not read, and goes on once resumed: the restart said first, the message after', { timeout: 120_000 }, async () => {
  const { repo, prompts, done } = await setUp()
  try {
    const id = '2026-12-03T21-00-00-000Z'
    await spawnSession(repo, { id, prompt: '[slow] work on the parser', driver: 'stand-in', mark: true })
    await until('the agent to work', async () => (await prompts()).length === 1)
    const checkout = worktreePath(repo, id)
    // Said while the agent works: the stand-in reads no message mid-turn, so it waits in the inbox.
    await appendInbox(inboxPath(checkout), { kind: 'message', text: 'Also update the docs.' })

    const told = await pauseSessions([repo], PAUSE)
    assert.equal(told.length, 1, "the session's process was told")
    assert.ok(!isPidAlive(told[0]!), 'and it ended')
    const paused = await findSession(repo, id)
    assert.equal(paused?.status, 'paused')
    assert.ok(existsSync(checkout), 'the checkout stays, for the session to go on in')
    const waiting = await readFile(waitingPath(repo, id), 'utf8')
    assert.deepEqual(
      waiting.trim().split('\n').map(line => (JSON.parse(line) as { text: string }).text),
      [restartedPrompt([]), 'Also update the docs.'],
      'the restart first, then what the agent never read',
    )
    assert.deepEqual((JSON.parse(waiting.split('\n')[0]!) as { by: unknown }).by, { openagent: 'restart' }, 'said by OpenAgent')

    assert.deepEqual(await resumePaused([repo]), [id])
    await until('the session to end', async () => (await findSession(repo, id))?.status === 'done')
    assert.deepEqual(await prompts(), ['[slow] work on the parser', restartedPrompt([]), 'Also update the docs.'], 'each said once, in order')
    assert.deepEqual(await takeInbox(waitingPath(repo, id)), [], 'nothing left waiting')
    assert.deepEqual(await resumePaused([repo]), [], 'a session that went on is not resumed again')
  } finally {
    await done()
  }
})

test('a turn that fails loses no message sent while it ran: they go next, in the conversation it began', { timeout: 60_000 }, async () => {
  const { repo, dir, prompts, done } = await setUp()
  try {
    const id = '2026-12-03T21-05-00-000Z'
    await spawnSession(repo, { id, prompt: '[fail] work on the parser', driver: 'stand-in', mark: true })
    await until('the agent to work', async () => (await prompts()).length === 1)
    const inbox = inboxPath(worktreePath(repo, id))
    await appendInbox(inbox, { kind: 'message', text: 'Also update the docs.', id: 'm1' })
    await appendInbox(inbox, { kind: 'message', text: 'Then the changelog.', id: 'm2', later: true })
    // Taken by the turn: held for its end.
    await until('the turn to take them', async () => !existsSync(inbox))
    await writeFile(join(dir, 'fail'), '')
    await until('the session to end', async () => (await findSession(repo, id))?.status === 'done')
    assert.deepEqual(await prompts(), ['[fail] work on the parser', 'Also update the docs.', 'Then the changelog.'])
    assert.equal(await readFile(join(dir, 'resumed.jsonl'), 'utf8'), 'false\ntrue\ntrue\n')
  } finally {
    await done()
  }
})

test('a prompt longer than a command line may be, a log pasted into it, reaches the agent whole, and its file is gone', { timeout: 60_000 }, async () => {
  const { repo, prompts, done } = await setUp()
  try {
    const id = '2026-12-03T20-30-00-000Z'
    const prompt = `Why does this fail?\n${'a line of the log, with a ’ in it\n'.repeat(12_000)}`.trim()
    await spawnSession(repo, { id, prompt, driver: 'stand-in', mark: true })
    await until('the session to end', async () => (await findSession(repo, id))?.status === 'done')
    assert.deepEqual((await prompts()).map(said => said === prompt), [true])
    assert.ok(!existsSync(sessionLinePath(repo, id)))
  } finally {
    await done()
  }
})

test('a session whose agent only waits on a command in the background, below the dashboard for the processor as all a session starts is, pauses too, the command ended with its turn, and goes on once resumed, told the command was cut off', { timeout: 120_000 }, async () => {
  const { repo, dir, prompts, done } = await setUp()
  try {
    const id = '2026-12-03T21-10-00-000Z'
    await spawnSession(repo, { id, prompt: '[background] start the test run', driver: 'stand-in', mark: true })
    await until('the command in the background', async () => existsSync(join(dir, 'background.pid')))
    const background = Number(await readFile(join(dir, 'background.pid'), 'utf8'))
    assert.ok(isPidAlive(background))
    assert.ok(getPriority(background) >= constants.priority.PRIORITY_BELOW_NORMAL, 'what the agent runs is below the dashboard for the processor (#3189)')

    const started = Date.now()
    const told = await pauseSessions([repo], PAUSE)
    assert.equal(told.length, 1, "the session's process was told")
    assert.ok(!isPidAlive(told[0]!), 'and it ended')
    assert.ok(Date.now() - started < 5_000, `paused in ${Date.now() - started} ms, not after the agent's process was ended by force`)
    assert.equal((await findSession(repo, id))?.status, 'paused')
    await until('the command in the background to end', async () => !isPidAlive(background), 10_000)
    const waiting = await readFile(waitingPath(repo, id), 'utf8')
    assert.deepEqual(waiting.trim().split('\n').map(line => (JSON.parse(line) as { text: string }).text), [restartedPrompt(['sleep 300'])], 'the restart, and the command it cut off')

    assert.deepEqual(await resumePaused([repo]), [id])
    await until('the session to end', async () => (await findSession(repo, id))?.status === 'done')
    assert.deepEqual(await prompts(), ['[background] start the test run', restartedPrompt(['sleep 300'])])
  } finally {
    await done()
  }
})

test('a session at work that nothing paused, as at an update, lives on with the command its agent waits on, and is not resumed as the next app starts (#3244)', { timeout: 120_000 }, async () => {
  const { repo, dir, prompts, done } = await setUp()
  let background: number | undefined
  try {
    const id = '2026-12-28T21-20-00-000Z'
    await spawnSession(repo, { id, prompt: '[background] start the test run', driver: 'stand-in', mark: true })
    await until('the command in the background', async () => existsSync(join(dir, 'background.pid')))
    background = Number(await readFile(join(dir, 'background.pid'), 'utf8'))
    const [alive] = await sessionsAlive(repo)
    assert.equal(alive, id)
    const pid = (await lockHolder(repo, id, isPidAlive))!

    assert.deepEqual(await resumePaused([repo]), [])
    assert.ok(isPidAlive(pid) && isPidAlive(background))
    assert.equal((await findSession(repo, id))?.status, 'running')

    process.kill(pid, 'SIGINT')
    await until('the session to end', async () => !isPidAlive(pid))
    assert.deepEqual(await prompts(), ['[background] start the test run'], 'its agent was told of no restart')
  } finally {
    if (background !== undefined && isPidAlive(background)) process.kill(background)
    await done()
  }
})

test('a session of no process at work is left alone: nothing is told, nothing waited on', async () => {
  const { repo, done } = await setUp()
  try {
    const killed: number[] = []
    assert.deepEqual(await pauseSessions([repo, fileURLToPath(new URL('.', import.meta.url))], { kill: pid => void killed.push(pid) }), [])
    assert.deepEqual(killed, [])
  } finally {
    await done()
  }
})
