import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readyPrompt, type Driver, type AgentProviderSession, type DriverStartOptions } from '@openagt/agent-driver'
import { READY_NAMING_QUIET_MS, ReadyNaming, type NamingSetup } from './ready-naming.js'
import { askName, givenName, NAME_FILE_ENV, TITLE_SYSTEM } from './title.js'

// A session's name, from a naming session started before the session was: the session waiting is taken
// for the session, its process ended once it answered, and a session handed its name does not ask again.

/**
 * A naming agent whose sessions are started ready; `said` answers each prompt. Its process lives
 * on after it answered, as `claude` does for a while, until it is cancelled: `alive` counts them.
 */
function namingAgent(said: (prompt: string) => string = () => 'Fix flaky login test') {
  const starts: DriverStartOptions[] = []
  const asked: string[] = []
  const models: (string | undefined)[] = []
  let readies = 0
  let cancelled = 0
  const driver: Driver = {
    id: 'claude-code',
    namingModel: 'haiku',
    async start(opts) {
      starts.push(opts)
      const session: AgentProviderSession = {
        id: `naming-${starts.length}`,
        cwd: opts.cwd,
        prompt: () => Promise.reject(new Error('a naming session is only asked ready')),
        ready: opts => {
          readies++
          models.push(opts?.model)
          return readyPrompt(
            (words, stop) =>
              new Promise((resolve, reject) => {
                stop.addEventListener('abort', () => {
                  cancelled++
                  reject(new Error('cancelled'))
                })
                void words.then(prompt => {
                  asked.push(prompt)
                  resolve({ text: said(prompt) })
                })
              }),
          )
        },
        dispose: () => Promise.resolve(),
      }
      return session
    },
  }
  return { driver, starts, asked, models, cancelled: () => cancelled, alive: () => readies - cancelled }
}

const setupOf =
  (driver: Driver, key = 'same') =>
  async (): Promise<NamingSetup> => ({ key, driver })

/** Let the pool's background work (starting the next session) settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('a session is named by the session waiting for it, and no naming process is left once it answered', async () => {
  const agent = namingAgent()
  const pool = new ReadyNaming({ setup: setupOf(agent.driver) })
  await pool.prepare('/repo', 'claude-code')
  assert.equal(agent.starts.length, 1, 'one session waits')
  assert.equal(agent.starts[0]!.system, TITLE_SYSTEM)
  assert.equal(agent.starts[0]!.noTools, true)
  assert.deepEqual(agent.models, ['haiku'], 'on the small model')
  await pool.prepare('/repo', 'claude-code')
  assert.equal(agent.starts.length, 1, 'never a second for the same setup')

  assert.equal(await pool.name('/repo', 'fix the flaky login test', 'claude-code'), 'Fix flaky login test')
  assert.equal(agent.starts.length, 1, 'the waiting session was the one asked')
  assert.match(agent.asked[0]!, /--------\nfix the flaky login test\n--------/)
  await settle()
  // None is started for whatever session comes next: that one waited for a Start nobody made, and was
  // replaced by another each time it was ended — a `claude -p` under the dashboard for good.
  assert.equal(agent.starts.length, 1, 'no next one is started')
  assert.equal(agent.alive(), 0, 'the process that answered is ended')
  await pool.close()
})

test('with none waiting, a session is still named, by a session started then, and ended after', async () => {
  const agent = namingAgent()
  const pool = new ReadyNaming({ setup: setupOf(agent.driver) })
  assert.equal(await pool.name('/repo', 'make the readme shorter', 'claude-code'), 'Fix flaky login test')
  await settle()
  assert.equal(agent.starts.length, 1)
  assert.equal(agent.alive(), 0)
  await pool.close()
})

test('a session that waited too long for a Start is ended, and none is started in its place', async () => {
  const agent = namingAgent()
  let now = 0
  const pool = new ReadyNaming({ setup: setupOf(agent.driver), now: () => now, maxWaitMs: 1000 })
  await pool.prepare('/repo', 'claude-code')
  assert.equal(agent.alive(), 1, 'one waits')
  now = 5000
  ;(pool as unknown as { lookOver(): void }).lookOver()
  await settle()
  assert.equal(agent.alive(), 0, 'its process is ended')
  assert.equal(agent.starts.length, 1, 'none replaces it: the next Start near starts one')
  await pool.close()
})

test('the launcher checking again right after its Start starts no naming session: none waits for nobody', async () => {
  const agent = namingAgent()
  let now = 0
  const pool = new ReadyNaming({ setup: setupOf(agent.driver), now: () => now })
  await pool.prepare('/repo', 'claude-code')
  assert.equal(await pool.name('/repo', 'fix the login test', 'claude-code'), 'Fix flaky login test')
  // The launcher clears its picks after its Start, and checks them again: that is no Start near.
  // It was a `claude -p` in an openagent-naming- folder that waited five minutes after every Start.
  now += 1_000
  await pool.prepare('/repo', 'claude-code')
  await settle()
  assert.equal(agent.starts.length, 1, 'no session is started for the check after the Start')
  assert.equal(agent.alive(), 0, 'no naming process is left once the session is named')
  // The launcher opened again later is a Start near, as ever.
  now += READY_NAMING_QUIET_MS
  await pool.prepare('/repo', 'claude-code')
  assert.equal(agent.starts.length, 2)
  await pool.close()
})

test('a Start while its naming session is still being started takes that one, and leaves none waiting', async () => {
  const agent = namingAgent()
  let open: () => void = () => {}
  const gate = new Promise<void>(resolve => {
    open = resolve
  })
  const slow: Driver = { ...agent.driver, start: async opts => (await gate, agent.driver.start(opts)) }
  const pool = new ReadyNaming({ setup: setupOf(slow) })
  const preparing = pool.prepare('/repo', 'claude-code')
  await settle()
  const named = pool.name('/repo', 'fix the login test', 'claude-code')
  await settle()
  open()
  await preparing
  assert.equal(await named, 'Fix flaky login test')
  await settle()
  assert.equal(agent.starts.length, 1, 'the session being started was the one asked')
  assert.equal(agent.alive(), 0, 'none is left waiting for a Start that already came')
  await pool.close()
})

test('a bare command and an agent with no small model are not named here', async () => {
  const agent = namingAgent()
  const pool = new ReadyNaming({ setup: setupOf(agent.driver) })
  assert.equal(pool.names('/work-queue'), false, 'a bare command is named from its report')
  assert.equal(pool.names('fix the login test'), true)
  assert.equal(await pool.name('/repo', '/triage quick', 'claude-code'), undefined)
  assert.equal(agent.starts.length, 0)
  await pool.close()
  // An agent with no small model starts no naming session: the session's words stay its name.
  const plain = namingAgent()
  const { namingModel: _none, ...withNone } = plain.driver
  const none = new ReadyNaming({ setup: setupOf(withNone) })
  assert.equal(await none.name('/repo', 'fix the login test', 'codex'), undefined)
  assert.equal(plain.starts.length, 0)
  await none.close()
  // Nor does one whose small model depends on the session's: the session asks for its name itself.
  const per = new ReadyNaming({ setup: setupOf({ ...withNone, namingModel: async () => 'p/small' }) })
  await per.prepare('/repo', 'opencode')
  assert.equal(await per.name('/repo', 'fix the login test', 'opencode'), undefined)
  assert.equal(plain.starts.length, 0)
  await per.close()
})

test('a session that waited too long is not asked: it is replaced', async () => {
  const agent = namingAgent()
  let now = 0
  const pool = new ReadyNaming({ setup: setupOf(agent.driver), now: () => now, maxWaitMs: 1000 })
  await pool.prepare('/repo', 'claude-code')
  now = 5000
  await pool.name('/repo', 'fix the login test', 'claude-code')
  assert.equal(agent.starts.length, 2, 'a fresh session answered')
  assert.equal(agent.cancelled() >= 1, true, 'the old one was ended')
  await pool.close()
})

test('a few setups wait at most, the one waiting longest going first', async () => {
  const agent = namingAgent()
  let now = 0
  const pool = new ReadyNaming({ setup: async repo => ({ key: repo, driver: agent.driver }), now: () => now, maxWaiting: 2 })
  for (const repo of ['/a', '/b', '/c']) {
    now += 10
    await pool.prepare(repo, 'claude-code')
  }
  const waiting = (pool as unknown as { waiting: Map<string, unknown> }).waiting
  assert.deepEqual([...waiting.keys()].sort(), ['/b', '/c'])
  await pool.close()
  assert.equal(waiting.size, 0, 'closing ends every one')
})

test('an answer that is a sentence names nothing', async () => {
  const agent = namingAgent(() => 'I cannot name this because the files you mention are not in the working directory at all')
  const pool = new ReadyNaming({ setup: setupOf(agent.driver) })
  assert.equal(await pool.name('/repo', 'read SKILL.md and follow it', 'claude-code'), undefined)
  await pool.close()
})

test('a session takes the name its starter wrote, and asks itself when the starter got none', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'given-name-'))
  try {
    const file = join(dir, 'name.json')
    const waiting = givenName(file)
    await writeFile(file, JSON.stringify({ title: 'Fix flaky login test' }))
    assert.equal(await waiting, 'Fix flaky login test')
    await assert.rejects(() => readFile(file), 'the file is taken')
    await writeFile(file, '{}')
    assert.equal(await givenName(file), 'ask')
    assert.equal(await givenName(join(dir, 'never.json'), undefined, 120), undefined, 'one that never comes names nothing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a session handed a name file reads it and never asks; the file is out of the environment its agent gets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'given-name-'))
  const agent = namingAgent(() => 'Asked here')
  try {
    const file = join(dir, 'name.json')
    process.env[NAME_FILE_ENV] = file
    const asked = askName(agent.driver, 'fix the login test')
    assert.equal(process.env[NAME_FILE_ENV], undefined)
    await writeFile(file, JSON.stringify({ title: 'Given by the dashboard' }))
    assert.equal(await asked.title, 'Given by the dashboard')
    assert.equal(agent.starts.length, 0)

    process.env[NAME_FILE_ENV] = file
    const fallback = askName(agent.driver, 'fix the login test')
    await writeFile(file, '{}')
    assert.equal(await fallback.title, 'Asked here', 'the starter got none: the session asks itself')
  } finally {
    delete process.env[NAME_FILE_ENV]
    await rm(dir, { recursive: true, force: true })
  }
})
