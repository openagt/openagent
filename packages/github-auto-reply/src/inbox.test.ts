import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Held } from '@openagt/automations'
import type { SessionCard } from '@openagt/sessions'
import type { GhRunner } from '@openagt/github'
import { Inbox, type KeptInbox, type Row } from './inbox.js'
import { MAYBE_NOT_FOR_YOU, listReplies, type Told } from './replies.js'
import { readOwed, updateOwed } from './owed.js'

// The inbox of a project's repository (#3044): every kind of comment ends with a session, or for no agent and why, also one the
// read of the open threads leaves out; what is neither is tried again, and said. A fake GitHub with one thread, asked as the
// scheduler's automation asks it.

const SESSION = '2026-12-20T07-00-00-000Z'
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
  /** GitHub has the thread no more. */
  gone?: boolean
}

/** GitHub's group of 👀 on words, as it answers one with some and one with none. */
const eyesGroup = (eyed: boolean): Json[] => [{ content: 'EYES', createdAt: eyed ? SAID : null }]

const PLACE = { issue: 'issues', 'pull request': 'pull', discussion: 'discussions' }
const addressOf = (kind: Kind): string => `https://github.com/o/r/${PLACE[kind]}/7`

async function fixture(world: World, session?: Partial<SessionCard>, over: { log?: string; acted?: false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'missed-'))
  await mkdir(join(dir, '.git'))
  const cache = join(dir, '.git', 'openagent', 'replies.json')
  const url = addressOf(world.kind)
  const eyes = new Set<string>()
  const lines: string[] = []
  const reacted: string[] = []
  /** The 🚀 and ❤️ the session's account put, by what they are on. */
  const answered = new Map<string, string>()
  /** What OpenAgent's own code wrote there, and where. */
  const posted: { path: string; body: string }[] = []
  let held: Held | undefined
  let refuses = false
  let down = false
  let unreadable = false
  let holds = false
  let same = false
  const handed: string[] = []
  let now = Date.parse(FIRST_LOOK)
  let sessions: SessionCard[] = session === undefined ? [] : [{ id: SESSION, startedAt: '2026-12-20T07:00:00.000Z', turnStartedAt: '2026-12-20T07:00:00.000Z', endedAt: '2026-12-20T09:00:00.000Z', status: 'done', branch: 'agent-s', caller: { host: 'this-box', gitAccount: 'octo-agent' }, ...session }]
  const words = (login: string, id: string, body: string, at: string, edited?: string): Json => ({ id, author: { login }, authorAssociation: 'MEMBER', body, createdAt: at, lastEditedAt: edited ?? null, url: `${url}#${id}`, reactionGroups: eyesGroup(eyes.has(id)) })
  const said = () => world.words.filter(word => Date.parse(word.at ?? SAID) <= now)
  const all = (): Json[] => [
    ...(world.agentWrote !== undefined ? [words('octo-agent', 'agent', `<img alt="Claude Code"> · [@rom's session](${world.agentWrote}/r/${SESSION})\n\nHi.\n\n<!-- openagent -->`, WROTE)] : []),
    ...posted.map((one, i) => words('octo-agent', `N_${i}`, one.body, new Date(now).toISOString())),
    ...said().filter(word => !/^(PRR|PRRC)_/.test(word.id)).map(word => words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID, word.edited)),
  ]
  /** The reviews `query` asks for, the last ones, each with its first line comments: `PRRC_<review>_<n>` is a line comment of the review `<review>`. */
  const reviews = (query: string): Json[] => {
    const asked = (what: RegExp) => Number(what.exec(query)?.[1] ?? Infinity)
    const review = (word: World['words'][number], id: string, body: string, comments: Json[]): Json => ({ ...words(word.by ?? 'rom', id, body, word.at ?? SAID), submittedAt: word.at ?? SAID, state: 'COMMENTED', comments: { nodes: comments.slice(0, asked(/comments\(first: (\d+)\)/)) } })
    const lines = said().filter(word => word.id.startsWith('PRRC_'))
    const reviewOf = (word: World['words'][number]) => word.id.split('_')[1]!
    const all = [
      ...said().filter(word => word.id.startsWith('PRR_')).map(word => review(word, word.id, word.body, [])),
      ...[...new Set(lines.map(reviewOf))].map(id => lines.filter(word => reviewOf(word) === id)).map(its => review(its[0]!, `PRR_${reviewOf(its[0]!)}`, '', its.map(word => ({ ...words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID), path: 'a.ts', line: 1, replyTo: null })))),
    ]
    return all.slice(-Math.min(all.length || 1, asked(/reviews\(last: (\d+)\)/)))
  }
  const thread = (query = ''): Json => ({
    ...words(world.agentOpened ? 'octo-agent' : 'rom', 'T_7', 'Something.', OPENED), url, number: 7, title: 'Seven', state: world.closed ? 'CLOSED' : 'OPEN', closed: world.closed === true, isAnswered: false, updatedAt: new Date(now).toISOString(),
    headRefName: 'elsewhere', isCrossRepository: false, reviews: { nodes: reviews(query) },
    comments: { pageInfo: { hasNextPage: false }, nodes: all().map(one => ({ ...one, replies: { nodes: [] } })) },
  })
  const rest = (node: Json): Json => ({ node_id: node['id'], user: node['author'], author_association: node['authorAssociation'], body: node['body'], created_at: node['createdAt'], html_url: node['url'], updated_at: node['lastEditedAt'] ?? node['createdAt'] })
  const gh: GhRunner = async args => {
    if (args[1] === '--include') {
      if (same) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\n\n[]'
    }
    if (args[1]?.includes('sort=updated&direction=asc')) {
      if (down) throw new Error('gh: HTTP 502')
      const from = Date.parse(/&since=([^&]+)/.exec(args[1])![1]!)
      const since = (nodes: Json[]): string => JSON.stringify(world.kind === 'discussion' ? [] : nodes.filter(node => Date.parse(String(node['updated_at'])) >= from))
      if (args[1].startsWith('repos/{owner}/{repo}/issues/comments?')) return since(all().map(rest))
      if (args[1].startsWith('repos/{owner}/{repo}/pulls/comments?')) return since(said().filter(word => word.id.startsWith('PRRC_')).map(word => rest(words(word.by ?? 'rom', word.id, word.body, word.at ?? SAID))))
      return since([{ ...rest(thread()), updated_at: said().map(word => word.edited ?? word.at ?? SAID).sort().at(-1) ?? OPENED }])
    }
    if (args[1]?.endsWith('/discussions/7')) {
      if (world.kind !== 'discussion') throw new Error('gh: HTTP 404')
      return 'T_7'
    }
    const body = args.find(arg => arg.startsWith('body='))?.slice('body='.length)
    if (body !== undefined) {
      if (refuses) throw new Error('gh: HTTP 502')
      posted.push({ path: args[1]!, body })
      return JSON.stringify({ id: posted.length, url: `${url}#notice-${posted.length}` })
    }
    const query = args.find(arg => arg.startsWith('query=')) ?? ''
    if (query.includes('viewerHasReacted')) return JSON.stringify({ data: { nodes: [...query.matchAll(/"([^"]+)"/g)].map(([, id]) => ({ id, reactionGroups: ['ROCKET', 'HEART'].map(content => ({ content, viewerHasReacted: answered.get(id!) === content })) })) } })
    if (query.includes('content: ROCKET')) {
      if (refuses) throw new Error('gh: HTTP 502')
      for (const [, id] of query.matchAll(/subjectId: "([^"]+)"/g)) answered.set(id!, 'ROCKET')
      return '{}'
    }
    const ids = (): string[] => [...query.matchAll(/"([^"]+)"/g)].map(found => found[1]!)
    if (query.includes('addReaction')) {
      if (refuses) throw new Error('gh: HTTP 502')
      for (const id of ids()) reacted.push(id), eyes.add(id)
      return '{}'
    }
    // Whose 👀 it is, asked before a session starts: another computer's would leave the call to it.
    if (query.includes('content: EYES, last')) return JSON.stringify({ data: { nodes: ids().map(id => ({ id, author: { login: 'rom' }, createdAt: SAID, reactions: { nodes: eyes.has(id) ? [{ user: { login: 'octo-agent' }, createdAt: SAID }] : [] } })) } })
    if (query.includes('discussion(number:')) return JSON.stringify({ data: { repository: { discussion: thread() } } })
    if (query.includes('t0: ')) {
      if (unreadable) throw new Error('gh: HTTP 502')
      return JSON.stringify({ data: { repository: { t0: world.gone ? null : thread(query) } } })
    }
    const listed = (kind: Kind) => ({ nodes: world.kind === kind ? [thread(query)] : [] })
    if (query.includes('closedIssues:')) {
      const of = (kind: Kind, closed: boolean) => (world.hidden || (world.closed === true) !== closed ? { nodes: [] } : listed(kind))
      return JSON.stringify({ data: { repository: { url: 'https://github.com/o/r', issues: of('issue', false), closedIssues: of('issue', true), pullRequests: of('pull request', false), closedPullRequests: of('pull request', true), discussions: world.hidden ? { nodes: [] } : listed('discussion') } } })
    }
    throw new Error(`not faked: ${args.join(' ')}`)
  }
  const look = (at: string): Promise<Told[]> => {
    now = Date.parse(at)
    return listReplies(dir, fakePlugins(), {
      gh, host: 'this-box', since: ON, now: () => now, cache, sessions: async () => sessions, working: async (_dir, card) => card, worked: async () => [], assignedSessions: async () => [],
      agents: () => ['octo-agent', 'other-agent'], people: async () => ['rom'], calledAs: async (_writer, named) => named, runsAs: () => 'octo-agent', dashboard: async () => HERE,
      diary: async () => [{ kind: 'output', id: 't', text: over.log ?? url, at: '2026-12-20T08:00:03Z' }],
      owed: session => join(dir, `${session}.json`), owedFor: () => join(dir, 'for.json'), acted: async () => over.acted !== false, heldBack: async () => held,
      hand: async (_run, message) => !holds && (handed.push(message.text), true),
      log: line => void lines.push(line),
    })
  }
  const rows = async (): Promise<Row[]> => (JSON.parse(await readFile(cache, 'utf8')) as { inbox: KeptInbox }).inbox.rows
  /** The comments still to be settled that wait for nothing: by id, why, and whether they are missed. */
  const stuck = async (): Promise<[string, string | undefined, boolean][]> => new Inbox({ floor: 0, rows: await rows() }).unsettled().filter(row => !row.waits).map(row => [row.id, row.why, row.late === true])
  const owed = async (file = SESSION) => (await readOwed(join(dir, `${file}.json`))).map(line => `${line.id}${line.done !== undefined ? ` done: ${line.done.how.split('#')[1] ?? line.done.how}` : line.woken !== undefined ? ' woken' : ''}`)
  return { look, rows, stuck, answered, posted, owed, holdBack: (by: Held | undefined) => void (held = by), handed, unchanged: (no: boolean) => void (same = no), hold: (no: boolean) => void (holds = no), hide: (no: boolean) => void (world.hidden = no), eyes, lines, reacted, url, dir, refuse: (no: boolean) => void (refuses = no), fail: (no: boolean) => void (down = no), break: (no: boolean) => void (unreadable = no), setSessions: (next: SessionCard[]) => void (sessions = next), sessions: () => sessions, done: () => rm(dir, { recursive: true, force: true }) }
}

/** What became of it, of what a look told the scheduler: also what begins with @ and a person goes to a session (#3469). */
const outcome = (told: Told[]): string => (told.length > 0 ? told.map(one => ('session' in one ? 'session' : 'new')).join('+') : 'nothing')

const CALL = '@octo-agent do it'
const TALK = 'Do the second one.'
const ASIDE = '@dani your call'

test('a comment on every kind of thread, whoever opened it, open or closed, its session found or not, has one outcome, also when the read of the open threads leaves its thread out; one that reaches no agent is said in the log, with why (#3037, #3044)', async () => {
  // Who takes part, open or closed, whose session, what is said, and what becomes of it.
  const rows: [Pick<World, 'agentOpened' | 'agentWrote' | 'closed'>, 'here' | 'gone', string, string][] = [
    [{ agentOpened: true }, 'here', TALK, 'session'],
    [{ agentOpened: true }, 'here', CALL, 'session'],
    [{ agentOpened: true }, 'here', ASIDE, 'session'],
    [{ agentOpened: true, closed: true }, 'here', TALK, 'session'],
    [{ agentOpened: true }, 'gone', TALK, 'new'],
    [{ agentOpened: true }, 'gone', ASIDE, 'new'],
    [{ agentOpened: true, closed: true }, 'gone', TALK, 'new'],
    [{ agentOpened: true, agentWrote: 'https://other.example' }, 'gone', TALK, 'nothing'],
    [{ agentWrote: HERE }, 'here', TALK, 'session'],
    [{ agentWrote: HERE }, 'here', CALL, 'session'],
    [{ agentWrote: HERE }, 'here', ASIDE, 'session'],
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
      for (const hidden of kind === 'discussion' ? [false] : [false, true]) {
        const f = await fixture({ kind, ...who, hidden, words: [{ id: 'W', body }] }, where === 'here' ? {} : undefined)
        try {
          assert.deepEqual(await f.look(FIRST_LOOK), [], name)
          assert.equal(outcome(await f.look('2026-12-20T10:01:30Z')), expected, `${name}${hidden ? ', left out' : ''}\n${f.lines.join('\n')}`)
          await f.look('2026-12-20T10:07:00Z')
          assert.deepEqual([await f.stuck(), f.lines.filter(line => line.includes('MISSED'))], [[], []], name)
          if (expected === 'nothing') assert.match(f.lines.join('\n'), /#W by @rom reaches no agent: /, name)
        } finally {
          await f.done()
        }
      }
    }
  }
})

test("every line comment reaches the agent's session: a dozen written one by one, each a review of its own, and one review with 35 of them", async () => {
  const [oneByOne, inOne] = [Array.from({ length: 12 }, (_, i) => `PRRC_r${i}_1`), Array.from({ length: 35 }, (_, i) => `PRRC_big_${i}`)]
  for (const ids of [oneByOne, inOne]) {
    const f = await fixture({ kind: 'pull request', agentOpened: true, words: ids.map(id => ({ id, body: `About ${id}.` })) }, {})
    try {
      await f.look(FIRST_LOOK)
      const told = await f.look('2026-12-20T10:01:30Z')
      assert.equal(told.length, 1)
      assert.deepEqual(ids.filter(id => !told[0]!.text.includes(`About ${id}.`)), [])
    } finally {
      await f.done()
    }
  }
})

test("#2925: a follow-up on an issue closed 12 minutes before, which the agent had answered and which calls nobody, reaches the agent's session", async () => {
  const f = await fixture({ kind: 'issue', closed: true, agentWrote: HERE, words: [{ id: 'W', by: 'suleimansh', body: 'Follow-up in #2912: the line stays as built here, but "Sent prompt" will show only on messages where more than my words was sent.' }] }, {})
  try {
    await f.look(FIRST_LOOK)
    const [told, ...more] = await f.look('2026-12-20T10:01:15Z')
    assert.deepEqual(more, [])
    assert.ok(told !== undefined && 'session' in told && told.session === SESSION)
    assert.ok(told.text.startsWith(`On issue #7 (${f.url}), closed, since your last turn began:\n- @suleimansh commented (${f.url}#W):\nFollow-up in #2912`) && told.text.endsWith(MAYBE_NOT_FOR_YOU))
    assert.deepEqual(f.reacted, ['W'])
  } finally {
    await f.done()
  }
})

test('a 👀 GitHub refuses is put again, with nothing handed twice; refused for a minute, it is missed, until it is put', async () => {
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
    const look = async (count: number, from: string): Promise<void> => {
      for (let i = 0; i < count; i++) await never.look(new Date(Date.parse(from) + i * 15_000).toISOString())
    }
    await look(4, '2026-12-20T10:01:15Z')
    assert.deepEqual(await never.stuck(), [['W', undefined, false]])
    await look(20, '2026-12-20T10:02:15Z')
    assert.deepEqual([never.handed.length, await never.stuck()], [1, [['W', undefined, true]]])
    assert.deepEqual(never.lines.filter(line => line.includes('MISSED')), [`[github-auto-reply] MISSED: ${never.url}#W by @rom: Session ${SESSION} has it, but GitHub refused its 👀`])
    assert.ok(never.lines.length < 14, 'less and less often')
    never.refuse(false)
    await look(8, '2026-12-20T10:08:00Z')
    assert.deepEqual([never.reacted, await never.stuck()], [['W'], []])
  } finally {
    await never.done()
  }
})

test("a comment written a moment before a session went on for something else, which its turn did not have, reaches it at the next look; one from before the agent was there does not", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await f.look(FIRST_LOOK)
    // The person sent it a message two seconds after the comment.
    const { endedAt: _endedAt, ...session } = f.sessions()[0]!
    f.setSessions([{ ...session, status: 'running', turnStartedAt: '2026-12-20T10:01:02.000Z' }])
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

test("what a caller says before the session their call starts is at work goes with the call, with its 👀: the automation's cap may hold that session for hours", async () => {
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
    f.setSessions([{ id: 'started', startedAt: '2026-12-20T10:02:00.000Z', turnStartedAt: '2026-12-20T10:02:00.000Z', endedAt: '2026-12-20T10:03:00.000Z', status: 'done', caller: { host: 'this-box', for: f.url, gitAccount: 'octo-agent' } }])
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
    f.setSessions([{ ...f.sessions()[0]!, status: 'done', endedAt: '2026-12-20T10:01:15.500Z' }])
    assert.equal((await f.look('2026-12-20T10:01:30Z')).length, 1)
    assert.deepEqual(f.reacted, ['W'])
  } finally {
    await f.done()
  }
})

test("on a pull request, a session that only wrote there hears it when no session made it: never in place of the one that did", async () => {
  const f = await fixture({ kind: 'pull request', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, {})
  try {
    const maker: SessionCard = { id: 'maker', startedAt: '2026-12-20T07:30:00.000Z', turnStartedAt: '2026-12-20T07:30:00.000Z', endedAt: '2026-12-20T08:10:00.000Z', status: 'done', branch: 'elsewhere', caller: { host: 'this-box', gitAccount: 'octo-agent' } }
    f.setSessions([...f.sessions(), maker])
    await f.look(FIRST_LOOK)
    assert.deepEqual((await f.look('2026-12-20T10:01:30Z')).map(told => ('session' in told ? told.session : '')), ['maker'])
  } finally {
    await f.done()
  }
})

test("words no session can be handed are tried again at each look, missed after a minute, said once in the log, and handed once they can be", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' })
  try {
    await f.look(FIRST_LOOK)
    f.hold(true)
    await f.look('2026-12-20T10:01:15Z')
    assert.deepEqual(await f.stuck(), [['W', `Session ${SESSION} could not be handed it`, false]])
    f.unchanged(true)
    for (const at of ['2026-12-20T10:01:45Z', '2026-12-20T10:02:15Z', '2026-12-20T10:02:45Z']) await f.look(at)
    assert.deepEqual(await f.stuck(), [['W', `Session ${SESSION} could not be handed it`, true]])
    assert.deepEqual(f.lines, [`[github-auto-reply] MISSED: ${f.url}#W by @rom: Session ${SESSION} could not be handed it`])
    f.hold(false)
    await f.look('2026-12-20T10:03:00Z')
    assert.deepEqual([f.handed.length, f.reacted, await f.stuck()], [1, ['W'], []])
  } finally {
    await f.done()
  }
})

test("a thread that cannot be read alone, and a list GitHub does not answer, leave the rest of the look be; each is missed after a minute, and what was written there is heard once it can be read", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, hidden: true, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await f.look(FIRST_LOOK)
    f.break(true)
    assert.deepEqual(await f.look('2026-12-20T10:01:15Z'), [])
    await f.look('2026-12-20T10:02:30Z')
    assert.deepEqual(await f.stuck(), [[f.url, 'It could not be read: gh: HTTP 502', true]])
    f.break(false)
    assert.deepEqual((await f.look('2026-12-20T10:02:45Z')).map(told => 'session' in told && told.session), [SESSION])
    assert.deepEqual([f.reacted, await f.stuck()], [['W'], []])
  } finally {
    await f.done()
  }
  const down = await fixture({ kind: 'issue', agentWrote: HERE, hidden: true, words: [{ id: 'W', body: TALK }] }, {})
  try {
    await down.look(FIRST_LOOK)
    down.fail(true)
    await down.look('2026-12-20T10:01:15Z')
    await down.look('2026-12-20T10:02:30Z')
    assert.deepEqual((await down.stuck()).map(([, why, late]) => [why, late]), [['What changed there could not be listed: gh: HTTP 502', true]])
    down.fail(false)
    assert.equal((await down.look('2026-12-20T10:20:00Z')).length, 1, 'it asks from where the last list ended')
    assert.deepEqual(await down.stuck(), [])
  } finally {
    await down.done()
  }
})

test("a comment, a review and a line comment the read leaves out are read all the same; a comment deleted before a session had it is forgotten, and an edited one is another", async () => {
  const world: World = { kind: 'pull request', agentWrote: HERE, hidden: true, words: [{ id: 'PRR_1', body: 'One thing.' }, { id: 'W', body: 'Nice' }] }
  const f = await fixture(world, { status: 'running' })
  try {
    await f.look(FIRST_LOOK)
    await f.look('2026-12-20T10:01:15Z')
    assert.deepEqual([f.handed.length, [...f.reacted].sort()], [1, ['PRR_1', 'W']])
    f.hold(true)
    world.words.push({ id: 'X', body: 'Never mind', at: '2026-12-20T10:01:20Z' })
    await f.look('2026-12-20T10:01:30Z')
    assert.deepEqual((await f.stuck()).map(([id]) => id), ['X'])
    world.words.pop()
    f.hold(false)
    await f.look('2026-12-20T10:01:45Z')
    assert.deepEqual([f.handed.length, await f.stuck()], [1, []])
    world.words[1]!.edited = '2026-12-20T10:01:50Z'
    world.words[1]!.body = 'Nice, but rename it'
    await f.look('2026-12-20T10:02:00Z')
    assert.equal(f.handed.length, 2)
    assert.match(f.handed[1]!, /Nice, but rename it/)
    assert.deepEqual([f.reacted.filter(id => id === 'W').length, await f.stuck()], [1, []], 'its 👀 is there already')
  } finally {
    await f.done()
  }
})

test('what is for no agent is said in the log once, with why: from before the agent was there, over a day old; what was there at the first look is past', async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'OLD', body: 'Before the agent.', at: '2026-12-20T08:10:00Z' }, { id: 'W', body: TALK }] }, {})
  try {
    f.setSessions([])
    await f.look('2026-12-20T08:00:30Z')
    await f.look('2026-12-20T08:20:00Z')
    await f.look('2026-12-20T08:26:00Z')
    assert.deepEqual(f.lines, [`[github-auto-reply] ${f.url}#OLD by @rom reaches no agent: no agent of this computer takes part there`])
    // The computer was away for two days.
    f.lines.length = 0
    assert.deepEqual(await f.look('2026-12-22T10:00:00Z'), [])
    await f.look('2026-12-22T10:06:00Z')
    assert.deepEqual(f.lines, [`[github-auto-reply] ${f.url}#W by @rom reaches no agent: it was over a day old when it was found`])
    assert.deepEqual(f.reacted, [])
  } finally {
    await f.done()
  }
  const past = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK, at: '2026-12-20T08:50:00Z' }] }, { turnStartedAt: '2026-12-20T08:55:00.000Z' })
  try {
    await past.look(FIRST_LOOK)
    assert.deepEqual(await past.look('2026-12-20T10:06:00Z'), [])
    assert.deepEqual([past.lines, past.reacted, await past.stuck()], [[], [], []])
  } finally {
    await past.done()
  }
})

test('the first look takes as past what its read left out too: a merged thread that changes later tells none of it again', async () => {
  const world: World = { kind: 'pull request', agentOpened: true, closed: true, hidden: true, words: [{ id: 'W', body: TALK, at: '2026-12-20T08:50:00Z' }] }
  const f = await fixture(world, { turnStartedAt: '2026-12-20T08:55:00.000Z' })
  try {
    f.fail(true)
    await assert.rejects(f.look('2026-12-20T09:59:00Z'), /HTTP 502/, 'a first look that cannot know them is none')
    f.fail(false)
    assert.deepEqual(await f.look(FIRST_LOOK), [])
    world.words.push({ id: 'N', body: 'And now this.', at: '2026-12-20T10:05:00Z' })
    const told = await f.look('2026-12-20T10:05:15Z')
    assert.deepEqual(told.map(one => [one.text.includes('And now this.'), one.text.includes(TALK)]), [[true, false]])
  } finally {
    await f.done()
  }
})

test("a call that waits for the session the scheduler starts is not missed, however long; a call that names two agents is each one's", async () => {
  const f = await fixture({ kind: 'issue', words: [{ id: 'C', body: '@octo-agent and @other-agent, look' }] })
  try {
    await f.look(FIRST_LOOK)
    assert.equal((await f.look('2026-12-20T10:01:15Z')).length, 2)
    await f.look('2026-12-20T12:00:00Z')
    assert.deepEqual([await f.stuck(), f.lines], [[], []])
    f.setSessions([{ id: 'one', startedAt: '2026-12-20T12:00:05.000Z', turnStartedAt: '2026-12-20T12:00:05.000Z', endedAt: '2026-12-20T12:01:00.000Z', status: 'done', caller: { host: 'this-box', for: f.url, gitAccount: 'octo-agent' } }])
    const told = await f.look('2026-12-20T12:02:00Z')
    assert.deepEqual(told.map(one => ('for' in one ? one.gitAccount : one.session)), ['other-agent'])
    assert.deepEqual((await f.rows()).map(row => [row.id, row.session]), [['C', 'one'], ['C', undefined]])
  } finally {
    await f.done()
  }
})

test("comments that wait for an ended session reach one all the same when their writer calls an agent there meanwhile (#2901), and when another session takes the thread over", async () => {
  // brillout's three comments on #2901 waited for the session that opened it; then someone called an agent there, and they went to nobody.
  const world: World = { kind: 'issue', agentOpened: true, words: [{ id: 'W', body: TALK }] }
  const f = await fixture(world, {})
  try {
    await f.look(FIRST_LOOK)
    assert.equal((await f.look('2026-12-20T10:01:15Z')).length, 1)
    world.words.push({ id: 'C', body: '@other-agent please do item 1', at: '2026-12-20T10:05:00Z' })
    const told = await f.look('2026-12-20T10:05:15Z')
    assert.deepEqual(told.map(one => [('session' in one ? one.session : 'new'), one.text.includes(TALK)]), [[SESSION, true], ['new', false]])
    // Another session works there now, and began after the comment: it stays the first's, and only one of them gets it.
    const [first] = f.sessions()
    f.setSessions([first!, { id: 'later', startedAt: '2026-12-20T10:06:00.000Z', turnStartedAt: '2026-12-20T10:06:00.000Z', status: 'running', caller: { host: 'this-box', for: f.url, gitAccount: 'other-agent' } }])
    assert.deepEqual((await f.look('2026-12-20T10:06:15Z')).map(one => 'session' in one && one.session), [SESSION])
    assert.doesNotMatch(f.handed.join('\n'), /Do the second one\./)
    // The first is deleted: whichever hears the thread is handed what it never got.
    f.setSessions([f.sessions()[1]!])
    await f.look('2026-12-20T10:07:30Z')
    assert.match(f.handed.join('\n'), /Do the second one\./)
    assert.deepEqual(await f.stuck(), [])
  } finally {
    await f.done()
  }
})

test('a comment edited while it waits for its session is that one comment, as it reads now, with its 👀', async () => {
  const world: World = { kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }
  const f = await fixture(world, {})
  try {
    await f.look(FIRST_LOOK)
    await f.look('2026-12-20T10:01:15Z')
    world.words[0]!.edited = '2026-12-20T10:01:20Z'
    world.words[0]!.body = 'Do the third one.'
    const told = await f.look('2026-12-20T10:01:30Z')
    assert.deepEqual(told.map(one => [one.text.includes('third'), one.text.includes('second')]), [[true, false]])
    f.setSessions([{ ...f.sessions()[0]!, status: 'done', turnStartedAt: '2026-12-20T10:01:35.000Z', endedAt: '2026-12-20T10:01:50.000Z' }])
    await f.look('2026-12-20T10:03:00Z')
    assert.deepEqual([await f.stuck(), f.lines], [[], []])
  } finally {
    await f.done()
  }
})

// No 👀 stays alone (#3469): a 🚀 or a ❤️ of an agent's, else what OpenAgent's own code says there (`unanswered.ts`).

/** The notice without its first line and its marks. */
const noticed = (posted: readonly { body: string }[]): string[] => posted.map(({ body }) => body.split('\n')[2]!)

test('a comment whose agent cannot start for 10 minutes is told so where it was written, once, with what holds it back and no account named; the comment is no answer: the session starts all the same', async () => {
  for (const kind of ['issue', 'pull request', 'discussion'] as const) {
    const f = await fixture({ kind, words: [{ id: 'C', body: CALL }] })
    try {
      await f.look(FIRST_LOOK)
      f.holdBack('automation-limit')
      for (const at of ['10:01:15', '10:05:00', '10:11:00']) assert.equal((await f.look(`2026-12-20T${at}Z`)).length, 1)
      assert.equal(f.posted.length, 0, 'not yet')
      // Nothing changed on GitHub meanwhile.
      f.unchanged(true)
      for (const at of ['10:11:20', '10:11:35', '10:30:00']) assert.equal((await f.look(`2026-12-20T${at}Z`)).length, 1, 'told the scheduler all the while')
      assert.deepEqual(noticed(f.posted), [`**No agent has started on [this comment](${f.url}#C) yet:** automations have reached their usage limit. One starts by itself once there is usage again. To start it now, press "Run now" on the \`reply\` automation in [Automations](${HERE}/automations).`], kind)
      assert.match(f.posted[0]!.body, /^🤖 \*automated\*\n/)
      // What is said there next, while it waits, is under that notice; and the session has both once it starts.
      f.unchanged(false)
      f.setSessions([{ id: 'started', startedAt: '2026-12-20T10:31:00.000Z', turnStartedAt: '2026-12-20T10:31:00.000Z', status: 'running', caller: { host: 'this-box', for: f.url, gitAccount: 'octo-agent' } }])
      assert.deepEqual(await f.look('2026-12-20T10:31:15Z'), [])
      assert.deepEqual([f.posted.length, await f.stuck()], [1, []])
    } finally {
      await f.done()
    }
  }
})

test('comments that wait on one thread are told in one notice; one GitHub refuses is posted again after a while', async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }, { id: 'X', body: 'And the docs?' }, { id: 'LATE', body: 'Still there?', at: '2026-12-20T10:20:00Z' }] }, {})
  try {
    await f.look(FIRST_LOOK)
    f.holdBack('not-ready')
    await f.look('2026-12-20T10:01:15Z')
    f.refuse(true)
    await f.look('2026-12-20T10:11:20Z')
    await f.look('2026-12-20T10:11:35Z')
    assert.equal(f.lines.filter(line => line.includes('could not be said on GitHub: gh: HTTP 502')).length, 1, 'not at every look')
    f.refuse(false)
    await f.look('2026-12-20T10:16:25Z')
    await f.look('2026-12-20T10:20:15Z')
    await f.look('2026-12-20T10:31:00Z')
    assert.deepEqual(noticed(f.posted), [`**No agent has started on [this comment](${f.url}#W) and [this one](${f.url}#X) yet:** the agent provider can't start, for example because it's signed out. [Automations](${HERE}/automations) says why.`])
  } finally {
    await f.done()
  }
})

/** A session that was handed W and ended, \`status\`, then was woken for it and ended so again. */
async function wokenInVain(status: SessionCard['status'], over: { acted?: false } = {}, before: (f: Awaited<ReturnType<typeof fixture>>) => void = () => {}) {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' }, over)
  const leg = (from: string, to: string | undefined): void => f.setSessions([{ ...f.sessions()[0]!, turnStartedAt: `2026-12-20T${from}.000Z`, status: to === undefined ? 'running' : status, ...(to === undefined ? {} : { endedAt: `2026-12-20T${to}.000Z` }) }])
  await f.look(FIRST_LOOK)
  await f.look('2026-12-20T10:01:15Z')
  assert.deepEqual([f.handed.length, await f.owed()], [1, ['W']])
  leg('10:00:30', '10:02:00')
  await f.look('2026-12-20T10:02:10Z')
  const reminded = (await f.look('2026-12-20T10:02:25Z')).filter(told => told.text.includes('have not cleared'))
  assert.equal(reminded.length, 1, 'woken for it once')
  leg('10:02:30', undefined)
  await f.look('2026-12-20T10:02:40Z')
  leg('10:02:30', '10:03:00')
  before(f)
  assert.deepEqual(await f.look('2026-12-20T10:03:10Z'), [])
  await f.look('2026-12-20T10:03:25Z')
  return f
}

test('a session that read a comment and ended with no answer, woken for it once, has its writer told so, with the link to the session; one that put its 🚀 or ❤️ and ended well, or answered in words no rule reads, is no such one', async () => {
  const page = `${HERE}/`
  for (const [status, how] of [['done', 'ended'], ['stopped', 'was stopped'], ['failed', 'failed']] as const) {
    const f = await wokenInVain(status)
    try {
      assert.deepEqual(noticed(f.posted).map(text => text.replace(/\(https:\/\/box\.example\/[^)]*\)/, link => `(${link.includes(SESSION) && link.startsWith(`(${page}`) ? 'the session' : link})`)), [`**An agent read [this comment](${f.url}#W), but [its session](the session) ${how} before it answered.** To have it go on, write a comment here.`], status)
      assert.deepEqual(await f.owed(), ['W done: notice-1'])
    } finally {
      await f.done()
    }
  }
  for (const reaction of ['ROCKET', 'HEART']) {
    const f = await wokenInVain('done', {}, f => void f.answered.set('W', reaction))
    try {
      assert.deepEqual([f.posted, await f.owed()], [[], ['W done: its 🚀 or ❤️']], reaction)
    } finally {
      await f.done()
    }
  }
  // A 🚀 and then a failure is no answer.
  const failed = await wokenInVain('failed', {}, f => void f.answered.set('W', 'ROCKET'))
  try {
    assert.equal(failed.posted.length, 1)
  } finally {
    await failed.done()
  }
})

test("a session that failed before its agent began owes what it was started for all the same: it is woken for it, and when that fails too its writer is told that it could not begin", async () => {
  const f = await fixture({ kind: 'issue', words: [{ id: 'C', body: CALL }] }, undefined, { acted: false })
  try {
    await f.look(FIRST_LOOK)
    assert.equal((await f.look('2026-12-20T10:01:15Z')).length, 1)
    let clock = Date.parse('2026-12-20T10:02:00Z')
    const at = (s: number): string => new Date(clock + s * 1000).toISOString()
    const started: SessionCard = { id: SESSION, startedAt: at(0), turnStartedAt: at(0), endedAt: at(3), status: 'failed', caller: { host: 'this-box', for: f.url, gitAccount: 'octo-agent' } }
    f.setSessions([started])
    let wakes = 0
    for (let i = 0; i < 8; i++) {
      await f.look(at(10))
      if ((await f.look(at(25))).length > 0) {
        wakes++
        f.setSessions([{ ...started, turnStartedAt: at(30), endedAt: at(33) }])
      }
      clock += 60_000
    }
    assert.equal(wakes, 4, 'a wake that never reached the agent is given back three times')
    assert.equal(f.posted.length, 1)
    assert.match(noticed(f.posted)[0]!, /^\*\*An agent was to answer \[this comment\]\(.*#C\), but \[its session\]\(.*\) failed before it could begin\.\*\* To try again, write a comment here\.$/)
  } finally {
    await f.done()
  }
})

test("a session that ended with a comment open and cannot go on for 10 minutes has its writer told so once, and goes on once it can", async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'W', body: TALK }] }, { status: 'running' })
  try {
    await f.look(FIRST_LOOK)
    await f.look('2026-12-20T10:01:15Z')
    f.setSessions([{ ...f.sessions()[0]!, status: 'done', endedAt: '2026-12-20T10:02:00.000Z' }])
    f.holdBack('account-limit')
    for (const at of ['10:02:10', '10:06:00', '10:12:30', '10:18:00']) await f.look(`2026-12-20T${at}Z`)
    assert.equal(f.posted.length, 1)
    assert.match(noticed(f.posted)[0]!, /^\*\*An agent read \[this comment\]\(.*#W\), but \[its session\]\(.*\) ended before it answered, and hasn't gone on yet:\*\* every account of the agent provider has reached its limit\. One starts by itself once an account has usage again\.$/)
    assert.deepEqual(await f.owed(), ['W'])
  } finally {
    await f.done()
  }
})

test('what a session has owed for over a day, as from before this was there, is told nobody', async () => {
  const f = await fixture({ kind: 'issue', agentWrote: HERE, words: [{ id: 'OLD', body: TALK, at: '2026-12-18T09:00:00Z' }] }, { turnStartedAt: '2026-12-18T10:00:00.000Z', endedAt: '2026-12-18T10:05:00.000Z' })
  try {
    await updateOwed(join(f.dir, `${SESSION}.json`), () => [{ url: `${f.url}#OLD`, said: 'x', id: 'OLD', handed: '2026-12-18T09:00:05.000Z', woken: '2026-12-18T09:59:00.000Z' }])
    for (const at of ['10:00:00', '10:01:00', '10:20:00']) await f.look(`2026-12-20T${at}Z`)
    assert.deepEqual([f.posted, await f.owed()], [[], ['OLD woken']])
  } finally {
    await f.done()
  }
})
