import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FakeDriver, type FakeAgentProviderSession, readyPrompt, type Driver, type DriverStartOptions } from '@openagt/agent-driver'
import { mkdir, mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_TITLE, NAMING_DIR_PREFIX, NAMING_DIR_STALE_MS, isBareCommand, namesNoWork, itemsToName, nameFor, sweepNamingDirs, titleOf, titlePrompt, TITLE_SYSTEM } from './title.js'

// A session's short name: what the small model is asked, what is taken from its answer, and that the
// asking is a session of its own that never touches the session's record.

/** A fake agent that answers with `said` and records how it was started. */
function naming(said: string): Driver & { starts: DriverStartOptions[]; sessions: FakeAgentProviderSession[] } {
  const fake = new FakeDriver({ respond: () => said })
  const starts: DriverStartOptions[] = []
  const sessions: FakeAgentProviderSession[] = []
  return {
    id: 'claude-code',
    namingModel: 'haiku',
    starts,
    sessions,
    start: async opts => {
      starts.push(opts)
      const session = await fake.start(opts)
      sessions.push(session)
      return session
    },
  }
}

test('the prompt asks for a few words and carries what the person asked, fenced off as text to name', () => {
  const asked = titlePrompt('make readme.md shorter')
  assert.match(asked, /two to five words/)
  assert.match(asked, /make readme\.md shorter/)
  // A prompt that names files was being read as a job to do, and in an empty folder the job could
  // not be done: the answer was a paragraph about the missing files, and the session went unnamed.
  assert.match(asked, /--------\nmake readme\.md shorter\n--------/)
  assert.match(asked, /text to name, not a request to you/)
  assert.match(TITLE_SYSTEM, /empty on purpose/)
  assert.match(TITLE_SYSTEM, /never look for the files or folders it names/)
})

test('what the model answered is taken as the name, free of the wrapping a model adds', () => {
  const asked = 'add a dark mode toggle'
  assert.equal(titleOf('README.md condensing', 'make readme.md shorter'), 'README.md condensing')
  assert.equal(titleOf('"Dark mode toggle"', asked), 'Dark mode toggle')
  assert.equal(titleOf('Title: Dark mode toggle.', asked), 'Dark mode toggle')
  // The lead-ins a small model writes when it says what it is doing as well as doing it.
  assert.equal(titleOf('Session naming: Dark mode toggle', asked), 'Dark mode toggle')
  assert.equal(titleOf('Name: Dark mode toggle', asked), 'Dark mode toggle')
  // Models like to leave a blank line first: the name is the first line with anything on it.
  assert.equal(titleOf('\n\nDark mode toggle\n', asked), 'Dark mode toggle')
  // A colon of the name's own stays.
  assert.equal(titleOf('Dashboard: dark mode toggle', asked), 'Dashboard: dark mode toggle')
})

test('a name says what the work is, never that a name was asked for', () => {
  // Session 2026-12-06T02-31-01-133Z: Haiku put the naming step's words before the name, and the
  // session was listed as "Session naming request: machine and package manager check".
  const asked = 'Small check, change nothing: tell me in two sentences which machine you run on and which package manager to use here.'
  assert.equal(titleOf('Session naming request: machine and package manager check', asked), 'Machine and package manager check')
  // The other ways it answered the same words, asked ten times.
  assert.equal(titleOf('Session naming request: "Machine and package manager check"', asked), 'Machine and package manager check')
  assert.equal(titleOf('Session name: Machine and package manager check', asked), 'Machine and package manager check')
  assert.equal(titleOf('Naming session: Machine check', asked), 'Machine check')
  // Where the naming is in the name itself, there is no name to keep: the session keeps the person's words.
  assert.equal(titleOf('Machine check naming', asked), undefined)
  assert.equal(titleOf('Session naming request ignored', asked), undefined)
  assert.equal(titleOf('Naming session: Session naming probe check', asked), undefined)
  assert.equal(titleOf('Check the session name: Machine and package manager', asked), undefined)
  // The same words are the work's own when the person used them.
  assert.equal(titleOf('Session list sorting', 'sort the sessions in the list by date'), 'Session list sorting')
  assert.equal(titleOf('Page title fix', 'the page title is wrong'), 'Page title fix')
  assert.equal(titleOf('Branch naming rules', 'how are branches named here?'), 'Branch naming rules')
})

test('a name that ends in the word "session" is the name before it', () => {
  // Session ticket-platform/2026-12-08T02-03-11-044Z kept its whole prompt as its name: asked five
  // times on this computer, Haiku answered "Log wording test session" three times, "Log wording test run" twice.
  const asked = 'Log wording test, please ignore. Work only in a new temp folder, change nothing in the repo.\n1. Run exactly: cd . ; for i in 1 2 3 4; do sleep 5; done'
  assert.equal(titleOf('Log wording test session', asked), 'Log wording test')
  assert.equal(titleOf('Log wording test coding session', asked), 'Log wording test')
  assert.equal(titleOf('Log wording test run', asked), 'Log wording test run')
  // The word alone is no name, and one in the middle still says the name was asked for.
  assert.equal(titleOf('Session', asked), undefined)
  assert.equal(titleOf('Session naming test', asked), undefined)
  // A session the person asked about keeps it.
  assert.equal(titleOf('Login session', 'keep the login session for a week'), 'Login session')
  // So does one asked about in a file's name, its words joined by `_` and `-`: Haiku's answer, four
  // times of four, for a ticket's Start work, which a `\b` before "session" after the `_` lost.
  assert.equal(titleOf('Session leftovers ticket work', 'Work on tickets/2026-12-09_session-leftovers-shown.md. Do not start any other ticket.'), 'Session leftovers ticket work')
})

test('a sentence is no name, and neither is an empty answer: the session keeps the person\'s words', () => {
  const asked = 'commit hello.sh'
  // What an agent provider answered when it was asked in the session's own copy and looked around.
  assert.equal(titleOf('The file is hello.sh in the branch agent-2026-10-14T06-27-07-791Z, committed', asked), undefined)
  assert.equal(titleOf('a'.repeat(MAX_TITLE + 20), asked), undefined)
  assert.equal(titleOf('   \n  ', asked), undefined)
  assert.equal(titleOf('""', asked), undefined)
})

test('a slash command with at most its mode word is bare: it names the command, not the work', () => {
  assert.equal(isBareCommand('/work-queue'), true)
  assert.equal(isBareCommand('/triage quick'), true)
  assert.equal(isBareCommand('  /plan-tickets\n'), true)
  assert.equal(isBareCommand('/plan add a dark mode toggle'), false)
  assert.equal(isBareCommand('make readme.md shorter'), false)
  assert.equal(isBareCommand('/work-queue\nthen tell me'), false)
})

test('a bare command, and images sent with no words, say nothing of the work', () => {
  assert.deepEqual(['/work-queue', '', ' \n', 'make readme.md shorter'].map(namesNoWork), [true, true, true, false])
})

test('from a report, the model is told it reads what the agent did, and names the work', () => {
  const asked = titlePrompt('I fixed #2141: a second start joins the dashboard.', 'report')
  assert.match(asked, /What the agent reported when it finished/)
  assert.match(asked, /Name the work it did, not the report/)
  assert.match(asked, /--------\nI fixed #2141: a second start joins the dashboard\.\n--------/)
  assert.doesNotMatch(asked, /What the person asked/)
})

test('from what a bare command was handed, the model is told it reads what people wrote, and names what they ask', () => {
  const asked = titlePrompt('- @rom commented:\nWhy is the card empty?', 'handed')
  assert.match(asked, /what people wrote on an issue or a pull request/)
  assert.match(asked, /Name what they ask or want done, not the scheduler, the command or the answer/)
  assert.doesNotMatch(asked, /What the person asked|What the agent reported/)
})

test('from the task a bare command is started for, the model is told it reads a task, and names its subject', () => {
  const asked = titlePrompt('Create tickets/2026-12-14_jump-closes-on-one-esc.plan.md', 'task')
  assert.match(asked, /The task the agent is to do/)
  assert.match(asked, /Name that subject, not the list or the file/)
  assert.doesNotMatch(asked, /What the person asked|What the agent reported|what people wrote/)
})

test('from the items a bare command works on, the model is told the command comes first, then what it works on, and names both', () => {
  const named = itemsToName('/plan-tickets ', ['tickets/2026-12-20_safe-repo-list-emojis.md', 'tickets/2026-12-20_cart-totals.md'])
  assert.equal(named, '/plan-tickets\ntickets/2026-12-20_safe-repo-list-emojis.md\ntickets/2026-12-20_cart-totals.md')
  const asked = titlePrompt(named, 'items')
  assert.match(asked, /the command the agent runs, on the first line, and under it what the command works on, one a line/)
  assert.match(asked, /Name what the command does and to what/)
  assert.ok(asked.includes(`--------\n${named}\n--------`))
  assert.doesNotMatch(asked, /What the person asked|What the agent reported|what people wrote|The task the agent is to do/)
})

test('the agent is asked in a session of its own, on its small model', async () => {
  const driver = naming('README.md condensing')
  assert.equal(await nameFor(driver, { prompt: 'make readme.md shorter' }), 'README.md condensing')
  assert.equal(driver.starts.length, 1)
  assert.equal(driver.sessions[0]?.sent[0]?.model, 'haiku', "the agent's own small model")
  assert.equal(driver.starts[0]?.system, TITLE_SYSTEM)
  // An empty folder of its own, never the session's copy: there is nothing there to look at, and
  // nothing of it makes the session's tree dirty.
  assert.ok(driver.starts[0]?.cwd.includes('openagent-naming-'))
  assert.deepEqual(await readdir(driver.starts[0]!.cwd).catch(() => 'gone'), 'gone', 'the folder is removed after')
  // The naming session keeps no log: nothing of it reaches the session's own record.
  assert.equal(driver.starts[0]?.log, undefined)
})

test('an agent with no small model named for it, and one that fails, name nothing', async () => {
  assert.equal(await nameFor(new FakeDriver({ respond: () => 'Anything' }), { prompt: 'do it' }), undefined)
  const broken: Driver = { id: 'claude-code', namingModel: 'haiku', start: () => Promise.reject(new Error('not logged in')) }
  assert.equal(await nameFor(broken, { prompt: 'do it' }), undefined)
})

test('the process that named the session is ended once it answered, never left to exit on its own', async () => {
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
  assert.equal(await nameFor(lingering, { prompt: 'make readme.md shorter' }), 'README.md condensing')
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

test('an agent with a small model for each model its sessions are on is asked for the one of this session; with none for it, the session keeps its words', async () => {
  const agent = naming('Dark mode toggle')
  const asked: (string | undefined)[] = []
  const per: Driver = { ...agent, namingModel: async model => (asked.push(model), model === 'p/big' ? 'p/small' : undefined) }
  assert.equal(await nameFor(per, { prompt: 'add a dark mode toggle', model: 'p/big' }), 'Dark mode toggle')
  assert.equal(await nameFor(per, { prompt: 'add a dark mode toggle', model: 'q/other' }), undefined)
  assert.equal(await nameFor(per, { prompt: 'add a dark mode toggle' }), undefined)
  assert.deepEqual(asked, ['p/big', 'q/other', undefined])
  assert.equal(agent.starts.length, 1)
})
