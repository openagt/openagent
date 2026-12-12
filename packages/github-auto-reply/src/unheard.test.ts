import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunCard } from '@openagt/agent-driver'
import type { GhRunner } from '@openagt/github'
import { MAYBE_NOT_FOR_YOU } from './replies.js'
import { leftPath, readLeft, readOwed } from './owed.js'
import { lookUnheard, unheardPrompt, type UnheardDeps, type UnheardStart } from './unheard.js'

// A ping of an agent account on a repository no project here reads (#2758): heard by the account's
// notifications, a session with no project started for it, the caller's next words handed to it.

const START = '2026-12-12T10:00:00.000Z'
const LATER = '2026-12-12T10:01:00.000Z'
const THREAD = 'https://github.com/nitedani/slopzero/issues/2'

/** A notification of the account's, on issue `number` of `repo`. */
const notification = (repo: string, number: number, type = 'Issue') => ({ reason: 'mention', subject: { type, url: `https://api.github.com/repos/${repo}/issues/${number}` }, repository: { full_name: repo } })

/** An issue or a comment as GitHub's REST answers it. */
const words = (id: string, login: string, body: string, at = '2026-12-12T10:00:30Z', url = `${THREAD}#issuecomment-${id}`) => ({ node_id: id, user: { login }, body, created_at: at, html_url: url })

interface World {
  notifications: unknown[]
  thread: Record<string, unknown>
  comments: unknown[]
  /** The 👀 already on words, as `takenElsewhere` answers them: `<id> <login>`. */
  eyes?: { id: string; login: string }[]
}

/** A fake GitHub as each account, a fake sessions home, and what each was asked to do. */
async function fixture(world: World, over: Partial<UnheardDeps> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'unheard-'))
  const asked: { as: string; args: string[] }[] = []
  const started: UnheardStart[] = []
  const handed: { run: string; text: string }[] = []
  const resumed: { run: string; text: string; by?: string }[] = []
  let now = Date.parse(START)
  const ghAs = async (login: string): Promise<GhRunner> => async args => {
    asked.push({ as: login, args })
    const path = args[1] ?? ''
    if (path.startsWith('notifications')) return JSON.stringify(world.notifications)
    if (/^repos\/[^/]+\/[^/]+\/issues\/\d+$/.test(path)) return JSON.stringify(world.thread)
    if (/\/comments\?/.test(path)) return JSON.stringify(world.comments)
    const query = args.find(arg => arg.startsWith('query='))
    if (query?.includes('reactions(content: EYES')) {
      return JSON.stringify({ data: { nodes: (world.eyes ?? []).map(eye => ({ id: eye.id, author: { login: 'brillout' }, createdAt: '2026-12-12T10:00:30Z', reactions: { nodes: [{ user: { login: eye.login }, createdAt: '2026-12-12T10:00:40Z' }] } })) } })
    }
    if (query?.includes('addReaction') || query?.includes('removeReaction')) return '{}'
    throw new Error(`not faked: ${args.join(' ')}`)
  }
  const deps: UnheardDeps = {
    agents: () => ['brillout-agent'],
    people: async () => ['brillout'],
    covered: async () => ['vikejs/vike'],
    ghAs,
    calledAs: async (_writer, named) => named,
    runs: async () => [],
    host: 'this-box',
    notReady: async () => undefined,
    start: async start => void started.push(start),
    hand: async (run, message) => (handed.push({ run: run.id, text: message.text }), true),
    resume: async (run, text, by) => (resumed.push({ run: run.id, text, ...(by !== undefined ? { by } : {}) }), true),
    owed: run => join(dir, `${run}.github-owed.json`),
    owedFor: (thread, account) => join(dir, `for ${encodeURIComponent(thread)} ${account}.github-owed.json`),
    keptAt: join(dir, 'unheard.json'),
    now: () => now,
    ...over,
  }
  /** Two looks: the first, an account's first, hears nothing before it; the second, a minute later, hears what came between. */
  const looks = async () => {
    await lookUnheard(deps)
    now = Date.parse(LATER)
    await lookUnheard(deps)
  }
  const eyed = () => asked.filter(one => one.args.some(arg => arg.includes('addReaction'))).map(one => ({ as: one.as, ids: [...one.args.join(' ').matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]) }))
  return { at: (iso: string) => void (now = Date.parse(iso)), dir, deps, asked, started, handed, resumed, looks, eyed, again: () => lookUnheard(deps), done: () => rm(dir, { recursive: true, force: true }) }
}

const PING = { notifications: [notification('nitedani/slopzero', 2)], thread: words('I_2', 'nitedani', 'An issue.', '2026-12-12T09:00:00Z', THREAD), comments: [words('C1', 'brillout', '@brillout-agent make a PR')] }

test("a teammate's ping on a repository no project here reads gets the account's 👀 and starts a session with no project for the thread, theirs, as that account", async () => {
  const f = await fixture(PING)
  try {
    await f.looks()
    assert.deepEqual(f.started.map(({ prompt: _prompt, ...start }) => start), [{ for: THREAD, account: 'brillout-agent', by: 'brillout', attached: `- @brillout commented on nitedani/slopzero#2 (${THREAD}#issuecomment-C1):\n@brillout-agent make a PR` }])
    assert.equal(f.started[0]!.prompt, unheardPrompt({ repo: 'nitedani/slopzero', number: 2, url: THREAD, kind: 'issue' }, 'brillout', 'brillout-agent'))
    assert.deepEqual(f.eyed(), [{ as: 'brillout-agent', ids: ['C1'] }])
    // The session owes the call from its start: it waits under the thread's address and the account.
    assert.deepEqual((await readOwed(f.deps.owedFor(THREAD, 'brillout-agent'))).map(line => line.url), [`${THREAD}#issuecomment-C1`])
    // Heard once: the next look starts nothing more.
    await f.again()
    assert.equal(f.started.length, 1)
  } finally {
    await f.done()
  }
})

test('the session is told where the repository is, to clone it, push to its fork when refused, and answer there with github comment', () => {
  const prompt = unheardPrompt({ repo: 'nitedani/slopzero', number: 2, url: THREAD, kind: 'issue' }, 'brillout', 'brillout-agent')
  assert.match(prompt, /^@brillout called you, @brillout-agent, on GitHub, on nitedani\/slopzero#2 \(https:\/\/github\.com\/nitedani\/slopzero\/issues\/2\), a repository that is no project here/)
  assert.match(prompt, /gh issue view 2 -R nitedani\/slopzero --comments/)
  assert.match(prompt, /gh repo clone nitedani\/slopzero/)
  assert.match(prompt, /`github fork`, then push again/)
  assert.match(prompt, /`github comment 2 --body "<text>"`, run inside your clone, never with `gh`/)
  assert.match(unheardPrompt({ repo: 'o/r', number: 5, url: 'https://github.com/o/r/pull/5', kind: 'pull request' }, 'a', 'b'), /gh pr checkout 5/)
})

test("a ping in the thread's own text counts as one in a comment", async () => {
  const f = await fixture({ ...PING, thread: words('I_2', 'brillout', 'Broken.\n\n@brillout-agent fix it', '2026-12-12T10:00:20Z', THREAD), comments: [] })
  try {
    await f.looks()
    assert.deepEqual(f.started.map(start => start.attached), [`- @brillout opened nitedani/slopzero#2 (${THREAD}):\nBroken.\n\n@brillout-agent fix it`])
  } finally {
    await f.done()
  }
})

test("a repository a project here reads is left to that project's reply check", async () => {
  const f = await fixture({ ...PING, notifications: [notification('vikejs/vike', 2)] })
  try {
    await f.looks()
    assert.deepEqual(f.started, [])
    assert.ok(!f.asked.some(one => one.args[1]?.startsWith('repos/')), 'nothing of the thread is read')
  } finally {
    await f.done()
  }
})

test("anyone else's ping, one inside code, one naming another account, and one not the caller's to make get nothing: no 👀, no session", async () => {
  for (const [comment, over] of [
    [words('C1', 'stranger', '@brillout-agent make a PR'), {}],
    [words('C1', 'brillout', 'Write `@brillout-agent make a PR` to call it'), {}],
    [words('C1', 'brillout', '@suleimansh-agent make a PR'), {}],
    // On a team, an account that is no teammate's is not theirs to call.
    [words('C1', 'brillout', '@brillout-agent make a PR'), { calledAs: async () => undefined }],
  ] as const) {
    const f = await fixture({ ...PING, comments: [comment] }, over)
    try {
      await f.looks()
      assert.deepEqual(f.started, [], comment.body)
      assert.deepEqual(f.eyed(), [], comment.body)
    } finally {
      await f.done()
    }
  }
})

test('a ping before the account was first looked at, and what the account wrote itself, start nothing', async () => {
  const f = await fixture({ ...PING, comments: [words('C0', 'brillout', '@brillout-agent make a PR', '2026-12-12T09:59:00Z'), words('C1', 'brillout-agent', '@brillout-agent noted')] })
  try {
    await f.looks()
    assert.deepEqual(f.started, [])
  } finally {
    await f.done()
  }
})

test("a person's own account signed in here is not watched: an @ of it names the person", async () => {
  const f = await fixture(PING, { agents: () => ['brillout', 'brillout-agent'] })
  try {
    await f.looks()
    assert.deepEqual([...new Set(f.asked.map(one => one.as))], ['brillout-agent'])
  } finally {
    await f.done()
  }
})

test("a call another machine holding the account took, its 👀 on it, is left to that machine; another account's 👀 takes nothing", async () => {
  const taken = await fixture({ ...PING, eyes: [{ id: 'C1', login: 'brillout-agent' }] })
  const other = await fixture({ ...PING, eyes: [{ id: 'C1', login: 'suleimansh-agent' }] })
  try {
    await taken.looks()
    assert.deepEqual(taken.started, [])
    assert.deepEqual(taken.eyed(), [])
    await other.looks()
    assert.equal(other.started.length, 1)
  } finally {
    await taken.done()
    await other.done()
  }
})

test('a session that cannot start now puts no 👀, and the call is heard again at the next look', async () => {
  let why: string | undefined = 'Claude Code is logged out.'
  const lines: string[] = []
  const f = await fixture(PING, { notReady: async () => why, log: line => void lines.push(line) })
  try {
    await f.looks()
    assert.deepEqual(f.started, [])
    assert.deepEqual(f.eyed(), [])
    assert.match(lines.join('\n'), /no session for @brillout's call on .* as @brillout-agent: Claude Code is logged out\./)
    // Half an hour on, GitHub is still asked for what changed since before that call.
    f.at('2026-12-12T10:30:00Z')
    await f.again()
    const sinces = f.asked.filter(one => one.args[1]?.startsWith('notifications')).map(one => /since=([^&]+)/.exec(one.args[1]!)?.[1])
    assert.ok(Date.parse(sinces.at(-1)!) < Date.parse('2026-12-12T10:00:30Z'), sinces.at(-1))
    why = undefined
    await f.again()
    assert.equal(f.started.length, 1)
  } finally {
    await f.done()
  }
})

test("a call whose run did not take it is no call heard: its 👀 is taken back, it is owed nowhere, and the next look starts it again", async () => {
  let refuses = true
  const lines: string[] = []
  const f = await fixture(PING, { log: line => void lines.push(line) })
  f.deps.start = async start => {
    if (refuses) throw new Error("the run's process ended before it took the run: --called-by names, with --row, the username on the git host whose words called for the run")
    f.started.push(start)
  }
  try {
    await f.looks()
    assert.deepEqual(f.started, [])
    assert.deepEqual(f.eyed(), [{ as: 'brillout-agent', ids: ['C1'] }])
    const unseen = f.asked.filter(one => one.args.some(arg => arg.includes('removeReaction')))
    assert.deepEqual(unseen.map(one => ({ as: one.as, ids: [...one.args.join(' ').matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]) })), [{ as: 'brillout-agent', ids: ['C1'] }])
    assert.deepEqual(await readOwed(f.deps.owedFor(THREAD, 'brillout-agent')), [])
    assert.match(lines.join('\n'), /no session for @brillout's call on .* as @brillout-agent: the run's process ended before it took the run/)
    refuses = false
    await f.again()
    assert.equal(f.started.length, 1)
    assert.deepEqual((await readOwed(f.deps.owedFor(THREAD, 'brillout-agent'))).map(line => line.url), [`${THREAD}#issuecomment-C1`])
    await f.again()
    assert.equal(f.started.length, 1, 'heard once it started')
  } finally {
    await f.done()
  }
})

/** The session started for the thread, as its record names it. */
const session = (status: RunCard['status']): RunCard => ({ id: 's1', startedAt: '2026-12-12T09:00:00Z', status, caller: { host: 'this-box', for: THREAD, gitAccount: 'brillout-agent' } })

test("the caller's next words reach the thread's session: handed while it works, a call among them 👀 and owed, other words left to it", async () => {
  const f = await fixture({ ...PING, comments: [words('C2', 'brillout', 'Without tests'), words('C3', 'brillout', '@brillout-agent and the docs', '2026-12-12T10:00:40Z')] }, { runs: async () => [session('running')] })
  try {
    await f.looks()
    assert.deepEqual(f.started, [])
    assert.equal(f.handed.length, 1)
    assert.equal(
      f.handed[0]!.text,
      [`On nitedani/slopzero#2 (${THREAD}), where you were called:`, `- @brillout commented on nitedani/slopzero#2 (${THREAD}#issuecomment-C2):\nWithout tests`, `- @brillout commented on nitedani/slopzero#2 (${THREAD}#issuecomment-C3):\n@brillout-agent and the docs`, '', MAYBE_NOT_FOR_YOU].join('\n'),
    )
    assert.deepEqual(f.eyed(), [{ as: 'brillout-agent', ids: ['C3'] }])
    assert.deepEqual((await readOwed(f.deps.owed('s1'))).map(line => line.url), [`${THREAD}#issuecomment-C3`])
    assert.deepEqual((await readLeft(leftPath(f.deps.owed('s1')))).map(line => line.id), ['C2'])
  } finally {
    await f.done()
  }
})

test('an ended session is resumed with them, for their writer; one still held by a process is tried again at the next look', async () => {
  let goes = false
  const f = await fixture({ ...PING, comments: [words('C2', 'brillout', '@brillout-agent and the docs')] }, { runs: async () => [session('done')] })
  f.deps.resume = async (run, text, by) => (goes ? (f.resumed.push({ run: run.id, text, ...(by !== undefined ? { by } : {}) }), true) : false)
  try {
    await f.looks()
    assert.deepEqual(f.resumed, [])
    assert.deepEqual(f.eyed(), [])
    goes = true
    await f.again()
    assert.deepEqual(f.resumed.map(({ run, by }) => ({ run, by })), [{ run: 's1', by: 'brillout' }])
    assert.deepEqual(f.eyed(), [{ as: 'brillout-agent', ids: ['C2'] }])
    await f.again()
    assert.equal(f.resumed.length, 1, 'heard once')
  } finally {
    await f.done()
  }
})

test("words whose resume its process refused are not heard: said in the log, and tried again at the next look", async () => {
  let refuses = true
  const lines: string[] = []
  const f = await fixture({ ...PING, comments: [words('C2', 'brillout', '@brillout-agent and the docs')] }, { runs: async () => [session('done')], log: line => void lines.push(line) })
  f.deps.resume = async (run, text, by) => {
    if (refuses) throw new Error("the run's process ended before it took the run: run s1 is still recorded running")
    return (f.resumed.push({ run: run.id, text, ...(by !== undefined ? { by } : {}) }), true)
  }
  try {
    await f.looks()
    assert.deepEqual(f.eyed(), [])
    assert.match(lines.join('\n'), /the words on .* did not reach session s1 as @brillout-agent: the run's process ended before it took the run/)
    refuses = false
    await f.again()
    assert.deepEqual(f.resumed.map(({ run }) => run), ['s1'])
  } finally {
    await f.done()
  }
})

test("a session of another machine, or of another account, is not this thread's here: a call starts this account's own", async () => {
  const f = await fixture(PING, { runs: async () => [{ ...session('running'), caller: { host: 'other-box', for: THREAD, gitAccount: 'brillout-agent' } }, { ...session('running'), id: 's2', caller: { host: 'this-box', for: THREAD, gitAccount: 'suleimansh-agent' } }] })
  try {
    await f.looks()
    assert.deepEqual(f.handed, [])
    assert.equal(f.started.length, 1)
  } finally {
    await f.done()
  }
})

test("what the watcher heard is kept by GitHub's ids, per account, in its file", async () => {
  const f = await fixture(PING)
  try {
    await f.looks()
    const kept = JSON.parse(await readFile(f.deps.keptAt, 'utf8')) as { accounts: Record<string, { heard: string[] }> }
    assert.deepEqual(kept.accounts['brillout-agent']?.heard, ['C1'])
  } finally {
    await f.done()
  }
})
