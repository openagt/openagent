import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readCards, type RecordsReader } from './records.js'

test('the cards of a folder are read many at a time and never all at once, and come newest first whatever the order they were read in', async () => {
  const id = (n: number): string => new Date(Date.UTC(2026, 6, 4, 0, n)).toISOString().replace(/[:.]/g, '-')
  const ids = Array.from({ length: 150 }, (_, n) => id(n))
  let open = 0
  let most = 0
  const reader: RecordsReader = {
    list: async dir => (dir === 'sessions' ? ['ada@example.com'] : ids.flatMap(session => [`${session}.json`, `${session}.jsonl`])),
    read: async path => {
      most = Math.max(most, ++open)
      const session = path.split('/').at(-1)!.replace('.json', '')
      // The newer the session, the later its card is there.
      await new Promise(resolve => setTimeout(resolve, ids.indexOf(session) % 7))
      open--
      return session === ids[3] ? '{not json' : JSON.stringify({ id: session, startedAt: '2026-07-04T00:00:00.000Z', status: 'done' })
    },
  }
  const cards = await readCards(reader, 'sessions')
  assert.deepEqual(cards.map(card => card.id), ids.filter(session => session !== ids[3]).reverse(), 'one that does not parse is left out')
  assert.deepEqual([...new Set(cards.map(card => card.person))], ['ada@example.com'])
  assert.equal(most, 64)
})
