import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FakeDriver } from '../fake.js'
import { readyPrompt } from '../ready-prompt.js'
import type { Driver, DriverStartOptions } from '@openagt/hooks'
import { mkdir, mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_TITLE, NAMING_DIR_PREFIX, NAMING_DIR_STALE_MS, isBareCommand, nameRun, sweepNamingDirs, titleOf, titlePrompt, TITLE_SYSTEM } from './title.js'

// A run's short name: what the small model is asked, what is taken from its answer, and that the
// asking is a session of its own that never touches the run's record.

/** A fake agent that answers with `said` and records how it was started. */
function naming(said: string): Driver & { starts: DriverStartOptions[] } {
  const fake = new FakeDriver({ respond: () => said })
  const starts: DriverStartOptions[] = []
  return {
    id: 'claude-code',
    namingModel: 'haiku',
    starts,
    start: opts => {
      starts.push(opts)
      return fake.start(opts)
    },
  }
}

test('the prompt asks for a few words and carries what the person asked, fenced off as text to name', () => {
  const asked = titlePrompt('make readme.md shorter')
  assert.match(asked, /two to five words/)
  assert.match(asked, /make readme\.md shorter/)
  // A prompt that names files was being read as a job to do, and in an empty folder the job could
  // not be done: the answer was a paragraph about the missing files, and the run went unnamed.
  assert.match(asked, /--------\nmake readme\.md shorter\n--------/)
  assert.match(asked, /text to name, not a request to you/)
  assert.match(TITLE_SYSTEM, /empty on purpose/)
  assert.match(TITLE_SYSTEM, /never look for the files or folders it names/)
})

test('what the model answered is taken as the name, free of the wrapping a model adds', () => {
  assert.equal(titleOf('README.md condensing'), 'README.md condensing')
  assert.equal(titleOf('"Dark mode toggle"'), 'Dark mode toggle')
  assert.equal(titleOf('Title: Dark mode toggle.'), 'Dark mode toggle')
  // The lead-ins a small model writes when it says what it is doing as well as doing it.
  assert.equal(titleOf('Session naming: Dark mode toggle'), 'Dark mode toggle')
  assert.equal(titleOf('Name: Dark mode toggle'), 'Dark mode toggle')
  // Models like to leave a blank line first: the name is the first line with anything on it.
  assert.equal(titleOf('\n\nDark mode toggle\n'), 'Dark mode toggle')
})

test('a sentence is no name, and neither is an empty answer: the run keeps the person\'s words', () => {
  // What a coding agent answered when it was asked in the run's own checkout and looked around.
  assert.equal(titleOf('The file is hello.sh in the branch agent-2026-10-14T06-27-07-791Z, committed'), undefined)
  assert.equal(titleOf('a'.repeat(MAX_TITLE + 20)), undefined)
  assert.equal(titleOf('   \n  '), undefined)
  assert.equal(titleOf('""'), undefined)
})

test('a slash command with at most its mode word is bare: it names the command, not the work', () => {
  assert.equal(isBareCommand('/work-queue'), true)
  assert.equal(isBareCommand('/triage quick'), true)
  assert.equal(isBareCommand('  /plan-tickets\n'), true)
  assert.equal(isBareCommand('/plan add a dark mode toggle'), false)
  assert.equal(isBareCommand('make readme.md shorter'), false)
  assert.equal(isBareCommand('/work-queue\nthen tell me'), false)
})

test('from a report, the model is told it reads what the agent did, and names the work', () => {
  const asked = titlePrompt('I fixed #2141: a second start joins the dashboard.', 'report')
  assert.match(asked, /What the agent reported when it finished/)
  assert.match(asked, /Name the work it did, not the report/)
  assert.match(asked, /--------\nI fixed #2141: a second start joins the dashboard\.\n--------/)
  assert.doesNotMatch(asked, /What the person asked/)
})

test('the agent is asked in a session of its own, on its small model', async () => {
  const driver = naming('README.md condensing')
  assert.equal(await nameRun(driver, { prompt: 'make readme.md shorter' }), 'README.md condensing')
  assert.equal(driver.starts.length, 1)
  assert.equal(driver.starts[0]?.model, 'haiku', "the agent's own small model")
  assert.equal(driver.starts[0]?.system, TITLE_SYSTEM)
  // An empty folder of its own, never the run's checkout: there is nothing there to look at, and
  // nothing of it makes the run's tree dirty.
  assert.ok(driver.starts[0]?.cwd.includes('openagent-naming-'))
  assert.deepEqual(await readdir(driver.starts[0]!.cwd).catch(() => 'gone'), 'gone', 'the folder is removed after')
  // The naming session keeps no log: nothing of it reaches the run's own record.
  assert.equal(driver.starts[0]?.log, undefined)
})

test('an agent with no small model named for it, and one that fails, name nothing', async () => {
  assert.equal(await nameRun(new FakeDriver({ respond: () => 'Anything' }), { prompt: 'do it' }), undefined)
  const broken: Driver = { id: 'claude-code', namingModel: 'haiku', start: () => Promise.reject(new Error('not logged in')) }
  assert.equal(await nameRun(broken, { prompt: 'do it' }), undefined)
})

test('the process that named the run is ended once it answered, never left to exit on its own', async () => {
  // `claude` takes a while to exit after its answer, and may not exit at all: nothing but the
  // naming may end it.
  let ended = false
  const lingering: Driver = {
    id: 'claude-code',
    namingModel: 'haiku',
    start: async opts => ({
      id: 'naming',
      cwd: opts.cwd,
      prompt: () => Promise.reject(new Error('asked ready')),
      ready: () =>
        readyPrompt(
          (words, stop) =>
            new Promise(resolve => {
              stop.addEventListener('abort', () => {
                ended = true
              })
              void words.then(() => resolve({ text: 'README.md condensing' }))
            }),
        ),
      dispose: () => Promise.resolve(),
    }),
  }
  assert.equal(await nameRun(lingering, { prompt: 'make readme.md shorter' }), 'README.md condensing')
  assert.equal(ended, true)
})

test('naming folders a process left behind are removed once older than any naming session lives, and no other folder', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'naming-sweep-'))
  try {
    const now = Date.now()
    const old = new Date(now - NAMING_DIR_STALE_MS - 60_000)
    for (const name of [`${NAMING_DIR_PREFIX}left`, `${NAMING_DIR_PREFIX}live`, 'someone-else']) await mkdir(join(parent, name))
    await utimes(join(parent, `${NAMING_DIR_PREFIX}left`), old, old)
    await utimes(join(parent, 'someone-else'), old, old)
    await sweepNamingDirs(parent, NAMING_DIR_STALE_MS, now)
    assert.deepEqual((await readdir(parent)).sort(), [`${NAMING_DIR_PREFIX}live`, 'someone-else'])
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})
