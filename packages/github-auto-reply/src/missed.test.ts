import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunCard } from '@openagt/agent-driver'
import type { GhRunner } from '@openagt/github'
import { MAYBE_NOT_FOR_YOU, EYES_TRIES, failingCheck, listReplies, noteCheck, missedWords, type Told } from './replies.js'
import { failingItems, lookMissed, missedItems, type MissedWord } from './missed.js'
import { readOwed } from './owed.js'

// The second check of a project's repository (#3037), and that both checks answer every kind of comment the same: a fake
// GitHub with one thread, asked as the scheduler's row asks it.

const RUN = '2026-12-20T07-00-00-000Z'
const HERE = 'https://box.example'
const [ON, OPENED, WROTE, FIRST_LOOK, SAID] = ['2026-12-20T06:00:00Z', '2026-12-20T08:00:00Z', '2026-12-20T08:30:00Z', '2026-12-20T10:00:00Z', '2026-12-20T10:01:00Z']

type Kind = 'issue' | 'pull request' | 'discussion'
type Json = Record<string, unknown>

interface World {
  kind: Kind
  /** The agent's account opened the thread; else a person did. */
  agentOpened?: true
  /** A comment of the agent's there, its first line linking its session on this dashboard. */
  agentWrote?: string
  closed?: true
  /** The words of maintainers there, by id: each a comment unless its id says a review or a line comment. */
  words: { id: string; body: string; at?: string; by?: string; edited?: string }[]
  /** The thread is not in the first check's read. */
  hidden?: boolean
}

/** GitHub's group of 👀 on words, as it answers one with some and one with none. */
const eyesGroup = (eyed: boolean): Json[] => [{ content: 'EYES', createdAt: eyed ? SAID : null }]

const PLACE = { issue: 'issues', 'pull request': 'pull', discussion: 'discussions' }
const addressOf = (kind: Kind): string => `https://github.com/o/r/${PLACE[kind]}/7`

async function fixture(world: World, session?: Partial<RunCard>, over: { log?: string } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'missed-'))
  await mkdir(join(dir, '.git'))
  const cache = join(dir, '.git', 'openagent', 'replies.json')
  const url = addressOf(world.kind)
  const eyes = new Set<string>()
  const lines: string[] = []
  const reacted: string[] = []
  let refuses = false
  let down = false
  let holds = false
  let same = false
  const handed: string[] = []
  let now = Date.parse(FIRST_LOOK)
  let runs: RunCard[] = session === undefined ? [] : [{ id: RUN, startedAt: '2026-12-20T07:00:00.000Z', turnStartedAt: '2026-12-20T07:00:00.000Z', endedAt: '2026-12-20T09:00:00.000Z', status: 'done', branch: 'agent-s', caller: { host: 'this-box', gitAccount: 'octo-agent' }, ...session }]
  const words = (login: string, id: string, body: string, at: string, edited?: string): Json => ({ id, author: { login }, authorAssociation: 'MEMBER', body, createdAt: at, lastEditedAt: edited ?? null, url: `${url}#${id}`, reactionGroups: eyesGroup(eyes.has(id)) })
  const said = () => world.words.filter(word => Date.parse(word.at ?? SAID) <= now)
  const all = (): Json[] => [
    ...(world.agentWrote !== undefined ? [words('octo-agent', 'agent', `<img alt="Claude Code"> · [@rom's session](${world.agentWrote}/r/${RUN})\n\nHi.\n\n<!-- openagent -->`, WROTE)] : []),
    ...said().filter(word => !/^(PRR|PRRC)_/.test(word.id)).map(word => words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID, word.edited)),
  ]
  const reviews = (): Json[] => said().filter(word => word.id.startsWith('PRR_')).map(word => ({ ...words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID), submittedAt: word.at ?? SAID, state: 'COMMENTED', comments: { nodes: [] } }))
  const thread = (): Json => ({
    ...words(world.agentOpened ? 'octo-agent' : 'rom', 'T_7', 'Something.', OPENED), url, number: 7, title: 'Seven', state: world.closed ? 'CLOSED' : 'OPEN', closed: world.closed === true, isAnswered: false, updatedAt: new Date(now).toISOString(),
    headRefName: 'elsewhere', isCrossRepository: false, reviews: { nodes: reviews() },
    comments: { pageInfo: { hasNextPage: false }, nodes: all().map(one => ({ ...one, replies: { nodes: [] } })) },
  })
  const rest = (node: Json): Json => ({ node_id: node['id'], user: node['author'], author_association: node['authorAssociation'], body: node['body'], created_at: node['createdAt'], html_url: node['url'] })
  const gh: GhRunner = async args => {
    if (args[1] === '--include') {
      if (same) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\n\n[]'
    }
    if (down && args[1]?.includes('?since=')) throw new Error('gh: HTTP 502')
    if (args[1]?.startsWith('repos/{owner}/{repo}/issues/comments?since=')) return JSON.stringify(world.kind === 'discussion' ? [] : all().map(rest))
    if (args[1]?.startsWith('repos/{owner}/{repo}/pulls/comments?since=')) return JSON.stringify(said().filter(word => word.id.startsWith('PRRC_')).map(word => ({ ...rest(words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID)), path: 'a.ts', line: 3 })))
    const query = args.find(arg => arg.startsWith('query=')) ?? ''
    const ids = (): string[] => [...query.matchAll(/"([^"]+)"/g)].map(found => found[1]!)
    if (query.includes('addReaction')) {
      if (refuses) throw new Error('gh: HTTP 502')
      for (const id of ids()) reacted.push(id), eyes.add(id)
      return '{}'
    }
    if (query.includes('on Reactable { reactionGroups')) return JSON.stringify({ data: { nodes: ids().map(id => ({ id, reactionGroups: eyesGroup(eyes.has(id)) })) } })
    // Whose 👀 it is, asked before a session starts: another computer's would leave the call to it.
    if (query.includes('content: EYES, last')) return JSON.stringify({ data: { nodes: ids().map(id => ({ id, author: { login: 'rom' }, createdAt: SAID, reactions: { nodes: eyes.has(id) ? [{ user: { login: 'octo-agent' }, createdAt: SAID }] : [] } })) } })
    if (query.includes('discussion(number:')) return JSON.stringify({ data: { repository: { discussion: thread() } } })
    if (query.includes('thread: ')) return JSON.stringify({ data: { repository: { url: 'https://github.com/o/r', thread: thread() } } })
    const listed = (kind: Kind) => ({ nodes: world.kind === kind ? [thread()] : [] })
    if (query.includes('reviews(last: 30)')) return JSON.stringify({ data: { repository: { url: 'https://github.com/o/r', pullRequests: listed('pull request'), discussions: listed('discussion') } } })
    if (query.includes('closedIssues:')) {
      const of = (kind: Kind, closed: boolean) => (world.hidden || (world.closed === true) !== closed ? { nodes: [] } : listed(kind))
      return JSON.stringify({ data: { repository: { url: 'https://github.com/o/r', issues: of('issue', false), closedIssues: of('issue', true), pullRequests: of('pull request', false), closedPullRequests: of('pull request', true), discussions: world.hidden ? { nodes: [] } : listed('discussion') } } })
    }
    throw new Error(`not faked: ${args.join(' ')}`)
  }
  const look = (at: string): Promise<Told[]> => {
    now = Date.parse(at)
    return listReplies(dir, {
      gh, host: 'this-box', since: ON, now: () => now, cache, runs: async () => runs, working: async (_dir, card) => card, worked: async () => [], claims: async () => [],
      agents: () => ['octo-agent'], people: async () => ['rom'], calledAs: async (_writer, named) => named, runsAs: () => 'octo-agent', dashboard: async () => HERE,
      diary: async () => [{ kind: 'output', id: 't', text: over.log ?? url, at: '2026-12-20T08:00:03Z' }],
      owed: run => join(dir, `${run}.json`), owedFor: () => join(dir, 'for.json'), acted: async () => true,
      hand: async (_run, message) => !holds && (handed.push(message.text), true),
      missed: lookMissed, log: line => void lines.push(line),
    })
  }
  const missed = async (): Promise<MissedWord[]> => (JSON.parse(await readFile(cache, 'utf8')) as { check: { missed: MissedWord[] } }).check.missed
  return { look, missed, handed, unchanged: (no: boolean) => void (same = no), hold: (no: boolean) => void (holds = no), hide: (no: boolean) => void (world.hidden = no), eyes, lines, reacted, url, dir, refuse: (no: boolean) => void (refuses = no), fail: (no: boolean) => void (down = no), setRuns: (next: RunCard[]) => void (runs = next), runs: () => runs, done: () => rm(dir, { recursive: true, force: true }) }
}

/** What became of it, of what a look told the scheduler and the 👀 it put. */
const outcome = (told: Told[], eyed: boolean): string => (told.length > 0 ? told.map(one => ('run' in one ? 'session' : 'new')).join('+') : eyed ? '👀' : 'nothing')

const CALL = '@octo-agent do it'
const TALK = 'Do the second one.'
const ASIDE = '@dani your call'

test('a comment on every kind of thread, whoever opened it, open or closed, its session found or not, has one outcome by the first check; when that misses one an agent should have, the second says so, and hands it to nobody (#3037, #3040)', async () => {
  // Who takes part, open or closed, whose session, what is said, and what becomes of it.
  const rows: [Pick<World, 'agentOpened' | 'agentWrote' | 'closed'>, 'here' | 'gone', string, string][] = [
    [{ agentOpened: true }, 'here', TALK, 'session'],
    [{ agentOpened: true }, 'here', CALL, 'session'],
    [{ agentOpened: true }, 'here', ASIDE, '👀'],
    [{ agentOpened: true, closed: true }, 'here', TALK, 'session'],
    [{ agentOpened: true }, 'gone', TALK, 'new'],
    [{ agentOpened: true }, 'gone', ASIDE, '👀'],
    [{ agentOpened: true, closed: true }, 'gone', TALK, 'new'],
    [{ agentOpened: true, agentWrote: 'https://other.example' }, 'gone', TALK, 'nothing'],
    [{ agentWrote: HERE }, 'here', TALK, 'session'],
    [{ agentWrote: HERE }, 'here', CALL, 'session'],
    [{ agentWrote: HERE }, 'here', ASIDE, '👀'],
    [{ agentWrote: HERE, closed: true }, 'here', TALK, 'session'],
    [{ agentWrote: HERE }, 'gone', TALK, 'new'],
    [{ agentWrote: HERE, closed: true }, 'gone', TALK, 'nothing'],
    [{ agentWrote: HERE, closed: true }, 'gone', CALL, 'new'],
    [{ agentWrote: 'https://other.example' }, 'gone', TALK, 'nothing'],
    [{}, 'gone', TALK, 'nothing'],
    [{}, 'gone', CALL, 'new'],
  ]
  for (const kind of ['issue', 'pull request', 'discussion'] as const) {
    for (const [who, where, body, expected] of rows) {
      const name = `${kind}, ${JSON.stringify(who)}, session ${where}: ${body}`
      for (const hidden of [false, true]) {
        const f = await fixture({ kind, ...who, hidden, words: [{ id: 'W', body }] }, where === 'here' ? {} : undefined)
        try {
          assert.deepEqual(await f.look(FIRST_LOOK), [], name)
          const told = await f.look(hidden ? '2026-12-20T10:07:00Z' : '2026-12-20T10:01:30Z')
          assert.equal(outcome(told, f.eyes.has('W')), hidden ? 'nothing' : expected, `${hidden ? 'second' : 'first'} check: ${name}\n${f.lines.join('\n')}`)
          assert.deepEqual((await f.missed()).map(word => word.id), hidden && expected !== 'nothing' ? ['W'] : [], name)
          if (!hidden) assert.deepEqual([await f.look('2026-12-20T10:07:00Z').then(() => f.missed()), f.lines.filter(line => line.includes('MISSED'))], [[], []], name)
          if (hidden && expected === 'nothing') assert.match(f.lines.join('\n'), /#W by @rom reaches no agent: /, name)
        } finally {
          await f.done()
        }
      }
    }
  }
})

test("#2925: a follow-up on an issue closed 12 minutes before, which the agent had answered and which calls nobody, reaches the agent's session", async () => {
  const f = await fixture({ kind: 'issue', closed: true, agentWrote: HERE, words: [{ id: 'W', by: 'suleimansh', body: 'Follow-up in #2912: the line stays as built here, but "Sent prompt" will show only on messages where more than my words was sent.' }] }, {})
  try {
    await f.look(FIRST_LOOK)
    const [told, ...more] = await f.look('2026-12-20T10:01:15Z')
    assert.deepEqual(more, [])
    assert.ok(told !== undefined && 'run' in told && told.run === RUN)
    assert.ok(told.text.startsWith(`On issue #7 (${f.url}), closed, since your last turn began:\n- @suleimansh commented (${f.url}#W):\nFollow-up in #2912`) && told.text.endsWith(MAYBE_NOT_FOR_YOU))
    assert.deepEqual(f.reacted, ['W'])
  } finally {
    await f.done()
  }
})

test("a comment the first check missed waits on the person, said once in the log, until it has a 👀; the first check, once it reads the thread, still hands it at once", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, hidden: true, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await f.look(FIRST_LOOK)
    await f.look('2026-12-20T10:05:30Z')
    assert.deepEqual(await f.missed(), [], 'under five minutes old')
    assert.deepEqual(await f.look('2026-12-20T10:10:30Z'), [])
    const word = { id: 'W', url: `${f.url}#W`, by: 'rom', at: SAID, on: '#7', why: `Session ${RUN} never got it` }
    assert.deepEqual(await f.missed(), [word])
    assert.deepEqual(await missedWords(f.dir, Date.parse('2026-12-20T10:11:00Z')), [word])
    assert.deepEqual(await missedWords(f.dir, Date.parse('2026-12-21T10:11:00Z')), [], 'a day later')
    assert.deepEqual(missedItems([word], 'project'), [{ kind: 'waiting', scope: 'project', id: `${f.url}#W`, words: 'Comment missed', title: "@rom's comment on #7", detail: `Session ${RUN} never got it`, since: SAID, fix: { label: 'Open comment', href: `${f.url}#W` } }])
    await f.look('2026-12-20T10:16:00Z')
    assert.deepEqual(f.lines, [`[github-auto-reply] MISSED: ${f.url}#W by @rom: Session ${RUN} never got it`])
    assert.deepEqual([f.reacted, await readOwed(join(f.dir, `${RUN}.json`))], [[], []])
    // Someone's own 👀 says it is dealt with.
    f.eyes.add('W')
    await f.look('2026-12-20T10:22:00Z')
    assert.deepEqual(await f.missed(), [])
    f.eyes.delete('W')
    f.hide(false)
    assert.deepEqual((await f.look('2026-12-20T10:22:15Z')).map(told => 'run' in told && told.run), [RUN])
    assert.deepEqual([f.reacted, await f.missed()], [['W'], []])
  } finally {
    await f.done()
  }
})

test('a 👀 GitHub refused is put again at the next look, with nothing handed twice; refused for good, it is missed', async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' })
  try {
    await f.look(FIRST_LOOK)
    f.refuse(true)
    await f.look('2026-12-20T10:01:15Z')
    assert.match(f.lines[0]!, /no 👀 could be put on W as @octo-agent: gh: HTTP 502/)
    f.unchanged(true)
    await f.look('2026-12-20T10:01:30Z')
    assert.deepEqual(f.reacted, [])
    f.refuse(false)
    assert.deepEqual([await f.look('2026-12-20T10:01:45Z'), f.reacted], [[], ['W']])
    await f.look('2026-12-20T10:02:00Z')
    assert.deepEqual([f.handed.length, f.reacted], [1, ['W']], 'once')
  } finally {
    await f.done()
  }
  const never = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' })
  try {
    await never.look(FIRST_LOOK)
    never.refuse(true)
    for (let i = 0; i < EYES_TRIES + 3; i++) await never.look(new Date(Date.parse('2026-12-20T10:01:15Z') + i * 15_000).toISOString())
    assert.equal(never.lines.length, EYES_TRIES)
    await never.look('2026-12-20T10:07:00Z')
    assert.equal(never.handed.length, 1)
    assert.deepEqual((await never.missed()).map(word => word.why), [`Session ${RUN} has it, but GitHub refused its 👀`])
  } finally {
    await never.done()
  }
})

test("a comment written a moment before a session went on for something else, which its turn did not have, reaches it at the next look; one from before the agent was there does not", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await f.look(FIRST_LOOK)
    // The person sent it a message two seconds after the comment.
    const { endedAt: _endedAt, ...run } = f.runs()[0]!
    f.setRuns([{ ...run, status: 'running', turnStartedAt: '2026-12-20T10:01:02.000Z' }])
    await f.look('2026-12-20T10:01:15Z')
    assert.equal(f.handed.length, 1)
    assert.match(f.handed[0]!, /Do the second one\./)
    await f.look('2026-12-20T10:01:30Z')
    assert.deepEqual([f.handed.length, f.reacted], [1, ['W']])
  } finally {
    await f.done()
  }
  const before = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'OLD', body: 'Before the agent.', at: '2026-12-20T08:10:00Z' }] }, { startedAt: '2026-12-20T08:20:00.000Z', turnStartedAt: '2026-12-20T08:20:00.000Z' })
  try {
    await before.look('2026-12-20T08:00:30Z')
    assert.deepEqual(await before.look('2026-12-20T09:30:00Z'), [])
    assert.deepEqual(before.reacted, [])
  } finally {
    await before.done()
  }
})

test("what a caller says before the session their call starts is at work goes with the call, with its 👀: the row's cap may hold that session for hours", async () => {
  const f = await fixture({ kind: 'issue', words: [{ id: 'C', body: CALL }, { id: 'W', body: 'With tests', at: '2026-12-20T10:01:40Z' }] })
  try {
    await f.look(FIRST_LOOK)
    assert.equal((await f.look('2026-12-20T10:01:15Z')).length, 1)
    const [told, ...more] = await f.look('2026-12-20T10:01:45Z')
    assert.deepEqual(more, [])
    assert.ok(told !== undefined && 'for' in told && told.text.includes(CALL) && told.text.includes('With tests') && told.text.endsWith(MAYBE_NOT_FOR_YOU))
    assert.deepEqual(f.reacted, ['C', 'W'])
    assert.deepEqual((await readOwed(join(f.dir, 'for.json'))).map(line => line.id), ['C', 'W'])
    // The session has both once it starts: neither is handed to it again.
    f.setRuns([{ id: 'started', startedAt: '2026-12-20T10:02:00.000Z', turnStartedAt: '2026-12-20T10:02:00.000Z', endedAt: '2026-12-20T10:03:00.000Z', status: 'done', caller: { host: 'this-box', for: f.url, gitAccount: 'octo-agent' } }])
    assert.deepEqual(await f.look('2026-12-20T10:03:15Z'), [])
  } finally {
    await f.done()
  }
})

test("a comment on a thread whose session answered a call and was deleted since starts a new one, the old call not with it", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'C', body: CALL, at: '2026-12-20T08:20:00Z' }, { id: 'W', body: TALK }] })
  try {
    f.eyes.add('C')
    assert.deepEqual(await f.look(FIRST_LOOK), [])
    const [told, ...more] = await f.look('2026-12-20T10:01:15Z')
    assert.deepEqual(more, [])
    assert.ok(told !== undefined && 'for' in told && told.text.includes(TALK) && !told.text.includes(CALL))
    assert.deepEqual(f.reacted, ['W'])
  } finally {
    await f.done()
  }
})

test("words a working session could not be handed, as it ended just then, are handed at the next look though nothing changed on GitHub", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' })
  try {
    await f.look(FIRST_LOOK)
    f.hold(true)
    await f.look('2026-12-20T10:01:15Z')
    f.unchanged(true)
    f.hold(false)
    f.setRuns([{ ...f.runs()[0]!, status: 'done', endedAt: '2026-12-20T10:01:15.500Z' }])
    assert.equal((await f.look('2026-12-20T10:01:30Z')).length, 1)
    assert.deepEqual(f.reacted, ['W'])
  } finally {
    await f.done()
  }
})

test("a review and a line comment the first check missed are missed as a comment is; one edited after its 👀 is not", async () => {
  const f = await fixture({ kind: 'pull request', agentWrote: HERE, hidden: true, words: [{ id: 'PRR_1', body: 'One thing.' }, { id: 'PRRC_1', body: 'Wrong place' }, { id: 'W', body: 'Nice', edited: '2026-12-20T10:02:00Z' }] }, {})
  try {
    f.eyes.add('W')
    await f.look(FIRST_LOOK)
    await f.look('2026-12-20T10:08:00Z')
    assert.deepEqual((await f.missed()).map(word => word.id).sort(), ['PRRC_1', 'PRR_1'])
  } finally {
    await f.done()
  }
})

test('what the second check leaves is said in the log once, with why: from before the agent was there, over a day old; what came before its first look is not its', async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'OLD', body: 'Before the agent.', at: '2026-12-20T08:10:00Z' }, { id: 'W', body: TALK }], hidden: true }, {})
  try {
    await f.look('2026-12-20T08:00:30Z')
    await f.look('2026-12-20T08:20:00Z')
    await f.look('2026-12-20T08:26:00Z')
    assert.deepEqual(f.lines, [`[github-auto-reply] ${f.url}#OLD by @rom reaches no agent: no agent of this computer takes part there`])
    // The machine was away for two days.
    f.lines.length = 0
    assert.deepEqual(await f.look('2026-12-22T10:00:00Z'), [])
    await f.look('2026-12-22T10:06:00Z')
    assert.deepEqual(f.lines, [`[github-auto-reply] ${f.url}#W by @rom reaches no agent: it was over a day old when it was found`])
    assert.deepEqual(f.reacted, [])
  } finally {
    await f.done()
  }
  const late = await fixture({ kind: 'issue', agentWrote: HERE, hidden: true, words: [{ id: 'W', body: TALK, at: '2026-12-20T09:50:00Z' }] }, {})
  try {
    await late.look(FIRST_LOOK)
    assert.deepEqual(await late.look('2026-12-20T10:06:00Z'), [])
    assert.deepEqual([late.lines, late.reacted], [[], []])
  } finally {
    await late.done()
  }
})

test("a second check GitHub does not answer leaves the look as it is, says so in the log, and is made again five minutes later", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, hidden: true, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await f.look(FIRST_LOOK)
    f.fail(true)
    assert.deepEqual(await f.look('2026-12-20T10:07:00Z'), [])
    assert.deepEqual(f.lines, ['[github-auto-reply] the comments with no 👀 could not be looked for: gh: HTTP 502'])
    f.fail(false)
    assert.deepEqual(await f.look('2026-12-20T10:08:00Z'), [])
    await f.look('2026-12-20T10:12:30Z')
    assert.deepEqual((await f.missed()).map(word => word.id), ['W'])
  } finally {
    await f.done()
  }
})

test("on a pull request, a session that only wrote there hears it when no session made it: never in place of the one that did", async () => {
  const f = await fixture({ kind: 'pull request', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, {})
  try {
    const maker: RunCard = { id: 'maker', startedAt: '2026-12-20T07:30:00.000Z', turnStartedAt: '2026-12-20T07:30:00.000Z', endedAt: '2026-12-20T08:10:00.000Z', status: 'done', branch: 'elsewhere', caller: { host: 'this-box', gitAccount: 'octo-agent' } }
    f.setRuns([...f.runs(), maker])
    await f.look(FIRST_LOOK)
    assert.deepEqual((await f.look('2026-12-20T10:01:30Z')).map(told => ('run' in told ? told.run : '')), ['maker'])
  } finally {
    await f.done()
  }
})

test("a reply check that fails for five minutes in a row waits on the person, with why, until it goes well: no comment reaches an agent meanwhile (#3040)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'failing-'))
  await mkdir(join(dir, '.git'))
  const at = (time: string) => Date.parse(`2026-12-20T${time}Z`)
  const said = async (time: string) => failingItems(await failingCheck(dir), at(time)).map(item => [item.words, item.detail, item.since])
  try {
    await noteCheck(dir, 'stdout maxBuffer length exceeded', at('10:00:00'))
    assert.deepEqual(await said('10:00:10'), [], 'one failure is a hiccup')
    await noteCheck(dir, 'stdout maxBuffer length exceeded', at('10:05:00'))
    assert.deepEqual(await said('10:05:10'), [['Comments not read', 'stdout maxBuffer length exceeded', '2026-12-20T10:00:00.000Z']])
    assert.deepEqual(await said('10:30:00'), [], 'the scheduler has been off since')
    await noteCheck(dir, undefined)
    assert.deepEqual(await said('10:05:10'), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
