import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { peopleOf, readCommitLines } from './people.js'
import { startOfId, type RecordsReader } from '@openagt/sessions'

const DAY = 86_400_000
const NOW = Date.parse('2026-10-25T12:00:00.000Z')
const idAt = (ms: number): string => new Date(ms).toISOString().replace(/:/g, '-').replace('.', '-')

/** Records in memory: a person's folder of cards, each read counted. */
function records(people: Record<string, { at: number; status: string; cost?: number }[]>): RecordsReader & { reads: string[] } {
  const files = new Map<string, string>()
  for (const [person, sessions] of Object.entries(people))
    for (const session of sessions) {
      const id = idAt(session.at)
      files.set(`sessions/${person}/${id}.json`, JSON.stringify({ id, startedAt: new Date(session.at).toISOString(), status: session.status, ...(session.cost !== undefined ? { cost: session.cost } : {}) }))
      files.set(`sessions/${person}/${id}.jsonl`, '')
    }
  const reads: string[] = []
  return {
    reads,
    list: async dir => [...new Set([...files.keys()].filter(path => path.startsWith(`${dir}/`)).map(path => path.slice(dir.length + 1).split('/')[0]!))],
    read: async path => {
      reads.push(path)
      return files.get(path)
    },
  }
}

test("a session's id says when it started", () => {
  assert.equal(startOfId('2026-10-25T00-36-42-115Z'), Date.parse('2026-10-25T00:36:42.115Z'))
})

test('each person who started sessions, the busiest first: the sessions of the last days, their cost, those going now and those waiting on an answer, the last one; the person at this computer marked, and named by git when no commit names them', async () => {
  const reader = records({
    'ada@x.dev': [
      { at: NOW - 1 * DAY, status: 'done', cost: 0.5 },
      { at: NOW - 2 * DAY, status: 'running', cost: 0.25 },
      { at: NOW - 3 * DAY, status: 'waiting' },
      { at: NOW - 30 * DAY, status: 'done', cost: 9 },
    ],
    'rom@y.dev': [{ at: NOW - 40 * DAY, status: 'done' }],
  })
  const people = await peopleOf(reader, 'sessions', NOW - 7 * DAY, { email: 'ADA@x.dev', name: 'Ada' })
  assert.deepEqual(people, [
    // With no commit to give a name, the person at this computer has git's.
    { person: 'ada@x.dev', name: 'Ada', sessions: 3, running: 1, waiting: 1, cost: 0.75, commits: 0, lastAt: new Date(NOW - DAY).toISOString(), you: true },
    { person: 'rom@y.dev', sessions: 0, running: 0, waiting: 0, cost: 0, commits: 0, lastAt: new Date(NOW - 40 * DAY).toISOString() },
  ])
  // Only the cards of those days are read: the older ones are passed over by their ids.
  assert.equal(reader.reads.length, 3)
})

test('whoever committed to the main branch is one of them too, by the name of their newest commit; a bot is no one; commits before the days asked for give a name only', async () => {
  const reader = records({ 'git@brillout.com': [{ at: NOW - 60 * DAY, status: 'done' }] })
  const commits = readCommitLines(
    [
      `git@brillout.com\tRomuald Brillout\t${(NOW - 2 * DAY) / 1000}`,
      `noreply@anthropic.com\tClaude\t${(NOW - 2 * DAY) / 1000}`,
      `41898282+github-actions[bot]@users.noreply.github.com\tgithub-actions[bot]\t${(NOW - 2 * DAY) / 1000}`,
      `42+rom@users.noreply.github.com\tRom\t${(NOW - 4 * DAY) / 1000}`,
      `new@z.dev\tNew Person\t${(NOW - 3 * DAY) / 1000}`,
      `git@brillout.com\tRom\t${(NOW - 5 * DAY) / 1000}`,
      `old@w.dev\tGone\t${(NOW - 90 * DAY) / 1000}`,
      'not a commit line',
    ].join('\n'),
  )
  const people = await peopleOf(reader, 'sessions', NOW - 30 * DAY, undefined, commits)
  assert.deepEqual(people.map(person => [person.person, person.name, person.commits, person.lastAt]), [
    ['git@brillout.com', 'Romuald Brillout', 2, new Date(NOW - 2 * DAY).toISOString()],
    ['new@z.dev', 'New Person', 1, new Date(NOW - 3 * DAY).toISOString()],
    // GitHub's own address for a person's account says no-reply, and is theirs.
    ['42+rom@users.noreply.github.com', 'Rom', 1, new Date(NOW - 4 * DAY).toISOString()],
  ])
})
