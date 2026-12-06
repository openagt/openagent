import { describe, expect, test } from 'vitest'
import { currentItem, itemAt, markCount, markOf, plainWords, railHeight, railItems, shortLink, topPercent, turnInView } from './prompt-rail.js'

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

  test("says a link by its words, and a bare one short: a pull request or an issue by its number, a commit by its hash, else its site and path", () => {
    expect(plainWords('Opened https://github.com/acme/openagent/pull/2511. See [the guide](https://example.com/docs/guide) and <https://github.com/acme/openagent/issues/7>')).toBe(
      'Opened #2511. See the guide and #7',
    )
    expect(plainWords('Opened [https://github.com/acme/openagent/pull/2511](https://github.com/acme/openagent/pull/2511)')).toBe('Opened #2511')
    // An answer's start can end inside a link's address.
    expect(plainWords('Done, see [the pull request](https://github.com/acme/open')).toBe('Done, see the pull request')
    expect(shortLink('https://github.com/acme/openagent/pull/2511#discussion_r123')).toBe('#2511')
    expect(shortLink('https://github.com/acme/openagent/pull/2511/files')).toBe('github.com/…/files')
    expect(shortLink('https://gitlab.com/acme/shop/-/merge_requests/12')).toBe('!12')
    expect(shortLink('https://github.com/acme/openagent/commit/78daf3e8148dccdf5095c2f94fd7c86c0d3dd5c2')).toBe('78daf3e')
    expect(shortLink('https://www.example.com/docs/')).toBe('example.com/docs')
    expect(shortLink('https://docs.example.com/guides/agents/long-sessions/the-jump-list?tab=2')).toBe('docs.example.com/…/the-jump-list')
    expect(shortLink('https://example.com/a/this-is-a-very-long-last-part-of-the-path')).toBe('example.com/…/this-is-a-very-long-last-part-o…')
    expect(shortLink('https://github.com/acme/openagent')).toBe('github.com/acme/openagent')
  })
})
