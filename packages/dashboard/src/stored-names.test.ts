import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { convertStoredNames } from './stored-names.js'

// The files as an OpenAgent before #3454, and one before #3481, wrote them, by hand, in its words: never
// with the packages' own helpers, which know the new ones only.

const ID = '2026-12-28T20-00-00-000Z'
const NO_PROJECT = '2026-12-29T20-00-00-000Z'
const git = nodeGitRunner()

interface Computer {
  env: NodeJS.ProcessEnv
  /** A file of the person's or the computer's, by its path under the config folder. */
  at: (...path: string[]) => string
  /** The project on its list. */
  shop: string
  /** Where the sessions with no project work. */
  home: string
}

/** What a computer's files were: each by its path, an object as JSON, a list as lines of JSON. */
const before = ({ at, shop, home }: Computer): Record<string, unknown> => {
  const card = { id: ID, startedAt: '2026-12-28T20:00:00.000Z', status: 'done', intent: '/reply', caller: { runner: { host: 'this-box', resumed: { by: 'reply', at: '2026-12-28T21:00:00.000Z' } }, sessionId: 'c-1', sessionCost: { id: 'c-1', usd: 2 } } }
  const log = [
    { kind: 'start', prompt: '/reply', attachedParts: [{ length: 3, plugin: '@openagt/scheduled-agents' }, { length: 2 }], by: { openagent: 'scheduler', row: 'reply', for: 'brillout' } },
    { kind: 'session', sessionId: 'c-1' },
    { kind: 'said', text: 'The table has a "row" and a "sessionId".' },
    { kind: 'result', text: 'Done.', sessionId: 'c-1' },
  ]
  const mine = at('openagent', 'projects', 'github.com', 'me', 'shop')
  return {
    [at('openagent-computer', 'data', 'settings.json')]: { 'projects.list': [{ id: 'shop', path: shop }, { id: 'gone', path: join(shop, 'gone') }], 'scheduled-agents.commands': { shop: { reply: { on: '2026-12-01T00:00:00.000Z' } } }, 'agent-driver.name-runs': false, 'agent-driver.name-runs@dani': true },
    [join(mine, 'agents', 'me@x', `${ID}.json`)]: card,
    [join(mine, 'agents', 'me@x', `${ID}.jsonl`)]: log,
    [join(mine, 'sessions', 'me@x', `${NO_PROJECT}.json`)]: { ...card, id: NO_PROJECT },
    [join(mine, 'settings.json')]: { 'skills.on': {} },
    [join(mine, 'tickets', 'queue.json')]: { tasks: [] },
    // A project with no remote, kept by its path, which names a folder as the records' is named.
    [at('openagent', 'projects', 'local', 'work', 'agents', 'bot', 'settings.json')]: { 'skills.on': {} },
    [at('openagent', 'sessions', 'agents', 'me@x', `${NO_PROJECT}.json`)]: { ...card, id: NO_PROJECT },
    [at('openagent.json')]: { preferences: { theme: 'dark', pinnedRuns: [ID], overviewLayouts: { '*': [{ id: '@openagt/scheduled-agents/scheduler', hidden: true }, { id: '@openagt/logs/recents' }] } } },
    [at('openagent-people', 'dani', 'openagent.json')]: { preferences: { pinnedRuns: [NO_PROJECT] } },
    [at('openagent-github.json')]: { runs: { 'github.com': 'my-agent' } },
    [join(shop, '.scheduler', 'state.json')]: { on: true, agents: { reply: 2 }, lastTick: { at: '2026-12-28T20:00:00.000Z', decisions: [{ command: 'reply', outcome: 'resumed', run: ID }], schedule: [{ command: 'tidy', onThisMachine: true, agent: 'codex', able: ['codex'] }] } },
    [join(shop, '.agent-runner', 'runs', `${ID}.waiting.jsonl`)]: [{ kind: 'message', text: 'Why?', by: { openagent: 'scheduler', row: 'reply' } }],
    [join(shop, '.git', 'openagent', 'replies.json')]: { etags: {}, given: [{ run: ID, since: 's', keys: ['C1'] }], handed: [{ run: ID, told: { run: ID, text: 'Why?' } }], inbox: { floor: 1, rows: [{ key: 'C1', id: 'C1', run: ID }] } },
    [join(shop, '.branches', `agent-${ID}`, '.openagent', `${ID}.json`)]: { ...card, status: 'paused' },
    [join(shop, '.branches', `agent-${ID}`, '.openagent', 'inbox.jsonl')]: [{ kind: 'message', text: 'And?', by: { openagent: 'scheduler', row: 'reply' } }],
    [join(home, NO_PROJECT, '.openagent', `${NO_PROJECT}.jsonl`)]: log,
    [join(home, '.openagent', 'github-auto-reply', 'unheard.json')]: { accounts: { 'my-agent': { inbox: { floor: 1, rows: [{ key: 'C2', id: 'C2', run: NO_PROJECT }] }, threads: {} } } },
  }
}

/** The same computer's files in the new words. */
const after = ({ at, shop, home }: Computer): Record<string, unknown> => {
  const card = { id: ID, startedAt: '2026-12-28T20:00:00.000Z', status: 'done', intent: '/reply', caller: { runner: { host: 'this-box', resumed: { by: 'reply', at: '2026-12-28T21:00:00.000Z' } }, agentProviderSessionId: 'c-1', agentProviderSessionCost: { id: 'c-1', usd: 2 } } }
  const log = [
    { kind: 'start', prompt: '/reply', attachedParts: [{ length: 3, plugin: '@openagt/automations' }, { length: 2 }], by: { openagent: 'scheduler', automation: 'reply', for: 'brillout' } },
    { kind: 'agent-provider-session', agentProviderSessionId: 'c-1' },
    { kind: 'said', text: 'The table has a "row" and a "sessionId".' },
    { kind: 'result', text: 'Done.', agentProviderSessionId: 'c-1' },
  ]
  const mine = at('openagent', 'projects', 'github.com', 'me', 'shop')
  return {
    [at('openagent-computer', 'data', 'settings.json')]: { 'projects.list': [{ id: 'shop', path: shop }, { id: 'gone', path: join(shop, 'gone') }], 'automations.picks': { shop: { reply: { on: '2026-12-01T00:00:00.000Z' } } }, 'sessions.name-sessions': false, 'sessions.name-sessions@dani': true },
    [join(mine, 'sessions', 'me@x', `${ID}.json`)]: card,
    [join(mine, 'sessions', 'me@x', `${ID}.jsonl`)]: log,
    [join(mine, 'sessions-elsewhere', 'me@x', `${NO_PROJECT}.json`)]: { ...card, id: NO_PROJECT },
    [join(mine, 'settings.json')]: { 'skills.on': {} },
    [join(mine, 'tickets', 'queue.json')]: { tasks: [] },
    [at('openagent', 'projects', 'local', 'work', 'agents', 'bot', 'settings.json')]: { 'skills.on': {} },
    [at('openagent', 'no-project', 'sessions', 'me@x', `${NO_PROJECT}.json`)]: { ...card, id: NO_PROJECT },
    [at('openagent.json')]: { preferences: { theme: 'dark', pinnedSessions: [ID], overviewLayouts: { '*': [{ id: '@openagt/automations/scheduler', hidden: true }, { id: '@openagt/logs/recents' }] } } },
    [at('openagent-people', 'dani', 'openagent.json')]: { preferences: { pinnedSessions: [NO_PROJECT] } },
    [at('openagent-github.json')]: { forSessions: { 'github.com': 'my-agent' } },
    [join(shop, '.scheduler', 'state.json')]: { on: true, agents: { reply: 2 }, lastTick: { at: '2026-12-28T20:00:00.000Z', decisions: [{ automation: 'reply', outcome: 'resumed', session: ID }], schedule: [{ automation: 'tidy', onThisComputer: true, agent: 'codex', able: ['codex'] }] } },
    [join(shop, '.agent-runner', 'sessions', `${ID}.waiting.jsonl`)]: [{ kind: 'message', text: 'Why?', by: { openagent: 'scheduler', automation: 'reply' } }],
    [join(shop, '.git', 'openagent', 'replies.json')]: { etags: {}, given: [{ session: ID, since: 's', keys: ['C1'] }], handed: [{ session: ID, told: { session: ID, text: 'Why?' } }], inbox: { floor: 1, rows: [{ key: 'C1', id: 'C1', session: ID }] } },
    [join(shop, '.branches', `agent-${ID}`, '.openagent', `${ID}.json`)]: { ...card, status: 'paused' },
    [join(shop, '.branches', `agent-${ID}`, '.openagent', 'inbox.jsonl')]: [{ kind: 'message', text: 'And?', by: { openagent: 'scheduler', automation: 'reply' } }],
    [join(home, NO_PROJECT, '.openagent', `${NO_PROJECT}.jsonl`)]: log,
    [join(home, '.openagent', 'github-auto-reply', 'unheard.json')]: { accounts: { 'my-agent': { inbox: { floor: 1, rows: [{ key: 'C2', id: 'C2', session: NO_PROJECT }] }, threads: {} } } },
  }
}

async function onComputer(body: (computer: Computer) => Promise<void>): Promise<void> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-stored-names-')))
  const config = join(dir, 'config')
  const shop = join(dir, 'shop')
  const computer: Computer = { env: { XDG_CONFIG_HOME: config }, at: (...path) => join(config, ...path), shop, home: join(config, 'openagent-sessions') }
  try {
    await mkdir(shop)
    await git(['init', '-q'], shop)
    for (const [path, value] of Object.entries(before(computer))) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, Array.isArray(value) ? value.map(line => `${JSON.stringify(line)}\n`).join('') : JSON.stringify(value), { mode: 0o600 })
    }
    await body(computer)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Every file OpenAgent keeps on the computer, read back. */
async function filesOf({ at, shop }: Computer): Promise<Record<string, unknown>> {
  const found: Record<string, unknown> = {}
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== '.git') await walk(path)
        else if (await stat(join(path, 'openagent')).catch(() => undefined)) await walk(join(path, 'openagent'))
      } else if (entry.name !== 'stored-names.json') {
        const text = await readFile(path, 'utf8')
        found[path] = path.endsWith('.jsonl') ? text.split('\n').filter(Boolean).map(line => JSON.parse(line) as unknown) : JSON.parse(text)
      }
    }
  }
  await walk(at())
  await walk(shop)
  return found
}

test("the files an OpenAgent before the new names wrote say them once it is updated: records, settings, picks and folders; a text that says an old word stays, and so do each file's permissions and dates", async () => {
  await onComputer(async computer => {
    const settings = computer.at('openagent-computer', 'data', 'settings.json')
    await utimes(settings, 1_000, 2_000)
    await git(['config', 'branch.agent-second.openagent-run', ID], computer.shop)
    await convertStoredNames(computer.env)
    assert.deepEqual(await filesOf(computer), after(computer))
    assert.equal((await git(['config', '--get', 'branch.agent-second.openagent-session'], computer.shop)).trim(), ID)
    await assert.rejects(git(['config', '--get', 'branch.agent-second.openagent-run'], computer.shop))
    const kept = await stat(settings)
    assert.deepEqual([kept.mode & 0o777, kept.mtimeMs], [0o600, 2_000_000])
  })
})

test('once done it is done: nothing is read for it again, so a folder that has an old name by then is left', async () => {
  await onComputer(async computer => {
    await convertStoredNames(computer.env)
    const lockFolder = join(computer.shop, '.agent-runner', 'runs')
    await mkdir(lockFolder)
    await convertStoredNames(computer.env, { kill: () => assert.fail('no session is paused again') })
    assert.deepEqual(await readdir(lockFolder), [])
  })
})

test('stopped at any point, it goes on there at the next start: the folder that takes the name another had is never taken for it', async () => {
  /** The folders with an old name, in the order they are renamed in. */
  const renamesOf = ({ at, shop }: Computer): [string, string][] => {
    const mine = at('openagent', 'projects', 'github.com', 'me', 'shop')
    return [
      [at('openagent', 'sessions'), at('openagent', 'no-project')],
      [at('openagent', 'no-project', 'agents'), at('openagent', 'no-project', 'sessions')],
      [join(mine, 'sessions'), join(mine, 'sessions-elsewhere')],
      [join(mine, 'agents'), join(mine, 'sessions')],
      [join(shop, '.agent-runner', 'runs'), join(shop, '.agent-runner', 'sessions')],
    ]
  }
  await onComputer(async computer => {
    // Stopped at the first of them, whose new place is taken: all are written down by then.
    const taken = computer.at('openagent', 'no-project')
    await mkdir(join(taken, 'taken'), { recursive: true })
    await assert.rejects(convertStoredNames(computer.env), { code: 'ENOTEMPTY' })
    assert.deepEqual(JSON.parse(await readFile(computer.at('openagent-computer', 'stored-names.json'), 'utf8')), { renames: renamesOf(computer), renamed: 0 })
    await rm(taken, { recursive: true })
    await convertStoredNames(computer.env)
    assert.deepEqual(await filesOf(computer), after(computer))
  })
  for (const done of [0, 1, 2, 3, 4, 5]) {
    for (const writtenDown of [true, false]) {
      if (done === 0 && !writtenDown) continue
      await onComputer(async computer => {
        const renames = renamesOf(computer)
        for (const [from, to] of renames.slice(0, done)) await rename(from, to)
        await writeFile(computer.at('openagent-computer', 'stored-names.json'), JSON.stringify({ renames, renamed: writtenDown ? done : done - 1 }))
        await convertStoredNames(computer.env)
        assert.deepEqual(await filesOf(computer), after(computer), `${done} renamed, ${writtenDown ? 'the last' : 'the one before the last'} written down`)
      })
    }
  }
})

test('a session at work pauses first, and what its process, of the version before, writes as it ends is converted too; the scheduler is stopped', async () => {
  await onComputer(async computer => {
    const { shop, at } = computer
    const card = join(at('openagent', 'projects', 'github.com', 'me', 'shop'), 'agents', 'me@x', `${ID}.json`)
    // The session's process: told to pause, it records the session paused, in its own words, and ends.
    const session = spawn(process.execPath, ['-e', `process.on('SIGUSR2', () => { require('fs').writeFileSync(${JSON.stringify(card)}, JSON.stringify({ id: '${ID}', status: 'paused', caller: { sessionId: 'c-2' } })); process.exit(0) }); console.log('up'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
    const scheduler = spawn(process.execPath, ['-e', `console.log('up'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
    const ended = Promise.all([once(session, 'exit'), once(scheduler, 'exit')])
    try {
      await Promise.all([once(session.stdout!, 'data'), once(scheduler.stdout!, 'data')])
      await writeFile(join(shop, '.agent-runner', 'runs', `${ID}.lock`), `${session.pid}\n`)
      await writeFile(join(shop, '.scheduler', 'state.json'), JSON.stringify({ on: true, pid: scheduler.pid }))
      const said: string[] = []
      await convertStoredNames(computer.env, { everyMs: 20, log: line => said.push(line) })
      assert.deepEqual((await ended).map(([code, signal]) => signal ?? code), [0, 'SIGTERM'])
      assert.deepEqual(said, ["◆ a session pauses while OpenAgent's files are updated, then goes on"])
      const converted = JSON.parse(await readFile(card.replace('/agents/', '/sessions/'), 'utf8')) as unknown
      assert.deepEqual(converted, { id: ID, status: 'paused', caller: { agentProviderSessionId: 'c-2' } })
    } finally {
      session.kill('SIGKILL')
      scheduler.kill('SIGKILL')
    }
  })
})

test('on a computer whose files have the names of #3454 already, "coding agent" becomes "agent provider" once: a session at work pauses first, and a text that says an old name stays', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-stored-names-')))
  const at = (...path: string[]): string => join(dir, 'config', ...path)
  const env = { XDG_CONFIG_HOME: at() }
  const shop = join(dir, 'shop')
  const mine = at('openagent', 'projects', 'github.com', 'me', 'shop')
  const write = async (path: string, text: string): Promise<void> => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  const lines = (...all: object[]): string => all.map(line => `${JSON.stringify(line)}\n`).join('')
  const card = join(mine, 'sessions', 'me@x', `${ID}.json`)
  const log = join(mine, 'sessions', 'me@x', `${ID}.jsonl`)
  const elsewhere = join(mine, 'sessions-elsewhere', 'me@x', `${NO_PROJECT}.json`)
  const inCopy = join(shop, '.branches', `agent-${ID}`, '.openagent', `${ID}.jsonl`)
  const marker = at('openagent-computer', 'stored-names.json')
  const said = { kind: 'action', label: 'Edit', detail: '{"codingAgentSessionId": "c-1"}' }
  // Its process, of the version before: told to pause, it records the session paused, in its own words, and ends.
  const session = spawn(process.execPath, ['-e', `process.on('SIGUSR2', () => { require('fs').writeFileSync(${JSON.stringify(card)}, JSON.stringify({ id: '${ID}', status: 'paused', caller: { codingAgentSessionId: 'c-2', codingAgentSessionCost: { id: 'c-2', usd: 2 } } })); process.exit(0) }); console.log('up'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  const ended = once(session, 'exit')
  try {
    await once(session.stdout!, 'data')
    await write(at('openagent-computer', 'data', 'settings.json'), JSON.stringify({ 'projects.list': [{ id: 'shop', path: shop }] }))
    await write(marker, JSON.stringify({ converted: '2027-01-01T23:45:58.312Z' }))
    await write(card, JSON.stringify({ id: ID, status: 'running', caller: { codingAgentSessionId: 'c-2' } }))
    await write(log, lines({ kind: 'start', prompt: 'Go.' }, { kind: 'coding-agent-session', codingAgentSessionId: 'c-2', at: 'now' }, said, { kind: 'result', text: 'Done.', codingAgentSessionId: 'c-2', codingAgentSessionLink: 'https://x.dev/c-2' }))
    await write(elsewhere, JSON.stringify({ id: NO_PROJECT, caller: { codingAgentSessionId: 'c-3' } }))
    await write(inCopy, lines({ kind: 'coding-agent-session', codingAgentSessionId: 'c-2' }))
    await write(join(shop, '.agent-runner', 'sessions', `${ID}.lock`), `${session.pid}\n`)

    await convertStoredNames(env, { everyMs: 20 })
    assert.deepEqual(await ended, [0, null])
    const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'))
    assert.deepEqual(await json(card), { id: ID, status: 'paused', caller: { agentProviderSessionId: 'c-2', agentProviderSessionCost: { id: 'c-2', usd: 2 } } })
    assert.equal(await readFile(log, 'utf8'), lines({ kind: 'start', prompt: 'Go.' }, { kind: 'agent-provider-session', agentProviderSessionId: 'c-2', at: 'now' }, said, { kind: 'result', text: 'Done.', agentProviderSessionId: 'c-2', agentProviderSessionLink: 'https://x.dev/c-2' }))
    assert.deepEqual(await json(elsewhere), { id: NO_PROJECT, caller: { agentProviderSessionId: 'c-3' } })
    assert.equal(await readFile(inCopy, 'utf8'), lines({ kind: 'agent-provider-session', agentProviderSessionId: 'c-2' }))
    assert.equal(((await json(marker)) as { converted: string }).converted, '2027-01-01T23:45:58.312Z')

    await write(join(shop, '.agent-runner', 'sessions', `${ID}.lock`), `${process.ppid}\n`)
    await convertStoredNames(env, { kill: () => assert.fail('once done, no session is paused again') })
  } finally {
    session.kill('SIGKILL')
    await rm(dir, { recursive: true, force: true })
  }
})

test('a computer with no file of OpenAgent yet has nothing to convert', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-stored-names-')))
  try {
    await convertStoredNames({ XDG_CONFIG_HOME: dir }, { kill: () => assert.fail('no session') })
    assert.deepEqual(await readdir(dir), ['openagent-computer'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
