import { describe, expect, test } from 'vitest'
import { currentItem, itemAt, markCount, markOf, plainWords, railHeight, railItems, topPercent, turnInView } from './prompt-rail.js'

describe('the jump list at the chat\'s left (#2503)', () => {
  test("has each message the person sent, with the agent's last words of its turn; words before the first message are no one's", () => {
    expect(railItems([{ said: 'hello' }, { id: 'a', sent: 'Fix the login' }, { said: 'Looking.' }, null, { said: 'Fixed it.' }, { id: 'b', sent: 'Now the tests' }, { id: 'c', sent: 'open PR now' }, { said: 'Opened #3826.' }])).toEqual([
      { id: 'a', text: 'Fix the login', answer: 'Fixed it.' },
      { id: 'b', text: 'Now the tests' },
      { id: 'c', text: 'open PR now', answer: 'Opened #3826.' },
    ])
  })

  test('stands its dashes 8px apart, as tall as the chat lets it, and shares a dash between neighbours where they would run together', () => {
    expect(railHeight(3)).toBe('min(16px, max(4rem, calc(100% - 8rem)))')
    expect([topPercent(0, 3), topPercent(1, 3), topPercent(2, 3), topPercent(0, 1)]).toEqual([0, 50, 100, 0])
    expect([markCount(10, 72), markCount(100, 50), markCount(100, 0)]).toEqual([10, 11, 100])
    expect([markOf(0, 100, 11), markOf(50, 100, 11), markOf(99, 100, 11), markOf(4, 10, 10)]).toEqual([0, 5, 10, 4])
  })

  test('says which message the pointer is over, along the rail', () => {
    expect([itemAt(100, 100, 80, 5), itemAt(140, 100, 80, 5), itemAt(400, 100, 80, 5), itemAt(0, 100, 80, 1), itemAt(0, 0, 0, 5)]).toEqual([0, 2, 4, 0, null])
  })

  test('reads the message being read: the first in view, else the one whose turn is; and which turns are in view', () => {
    const tops = [-900, -300, 200, 1400]
    expect(currentItem(tops, 0, 800)).toBe(2)
    expect(currentItem([-900, -300, 900], 0, 800)).toBe(1)
    expect(currentItem([100, 300], 0, 800)).toBe(0)
    expect(tops.map((_, index) => turnInView(tops, index, 0, 800, 2000))).toEqual([false, true, true, false])
  })

  test("says a message's words without its markdown, on one line", () => {
    expect(plainWords('## Fix **the** `login`\n\n- see [the issue](https://x/1)\n```ts\nconst a = 1\n```')).toBe('Fix the login see the issue const a = 1')
    expect(plainWords('keep snake_case_names and 2 * 3 * 4')).toBe('keep snake_case_names and 2 * 3 * 4')
  })
})
