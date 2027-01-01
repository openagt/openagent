import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ASK_EVERY_MS, signalComments } from './signal.js'

// The signal of the replies automation, GitHub scripted: each round's answers to the list of comments and to that of line comments.

type Answer = { status: number; etag?: string } | Error

async function heard(rounds: [Answer, Answer][]): Promise<{ signals: number[]; waits: number[]; lines: string[]; asked: { url: string; had: string | null }[]; error?: string }> {
  const until = new AbortController()
  const signals: number[] = []
  const waits: number[] = []
  const lines: string[] = []
  const asked: { url: string; had: string | null }[] = []
  let round = 0
  const fetching = (async (url: string, init: RequestInit) => {
    asked.push({ url, had: new Headers(init.headers).get('if-none-match') })
    const answer = rounds[round]![url.includes('/pulls/') ? 1 : 0]
    if (answer instanceof Error) throw answer
    return new Response(answer.status === 304 ? null : '[]', { status: answer.status, headers: answer.etag !== undefined ? { etag: answer.etag } : {} })
  }) as typeof fetch
  const wait = async (ms: number): Promise<void> => {
    waits.push(ms)
    if (++round === rounds.length) until.abort()
  }
  const error = await signalComments({ repo: 'o/r', token: 't', signal: () => void signals.push(round), log: line => void lines.push(line), until: until.signal, fetch: fetching, wait }).then(() => undefined, (err: Error) => err.message)
  return { signals, waits, lines, asked, ...(error !== undefined ? { error } : {}) }
}

const same: Answer = { status: 304 }

test('a comment, or one on a line, that came or changed is signalled, once; what was there at the start and an unchanged answer are not', async () => {
  const got = await heard([[{ status: 200, etag: 'a' }, { status: 200, etag: 'x' }], [same, same], [{ status: 200, etag: 'b' }, same], [same, same], [same, { status: 200, etag: 'y' }], [{ status: 200, etag: 'c' }, { status: 200, etag: 'z' }]])
  assert.deepEqual(got.signals, [2, 4, 5])
  assert.deepEqual(got.asked.filter(one => one.url.includes('/issues/')).map(one => one.had), [null, 'a', 'a', 'b', 'b', 'b'])
  assert.equal(got.asked[0]!.url, 'https://api.github.com/repos/o/r/issues/comments?sort=updated&direction=desc&per_page=1')
  assert.deepEqual(got.waits, Array(6).fill(ASK_EVERY_MS))
})

test('a GitHub that does not answer is said once and asked less and less often; what came meanwhile is signalled after; the other list is heard all along', async () => {
  const down: Answer = { status: 502 }
  const got = await heard([[{ status: 200, etag: 'a' }, { status: 200, etag: 'x' }], [new Error('fetch failed'), { status: 200, etag: 'y' }], [down, down], [down, down], [down, down], [down, down], [{ status: 200, etag: 'b' }, same]])
  assert.deepEqual(got.signals, [1, 6])
  assert.deepEqual(got.waits, [3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 3_000])
  assert.deepEqual(got.lines, ['[github-auto-reply] no signal of new comments while GitHub does not answer, the look every 15 seconds goes on: fetch failed'])
})

test('a token GitHub refuses ends it: started again, it reads the token anew', async () => {
  assert.equal((await heard([[{ status: 401 }, { status: 401 }]])).error, 'GitHub refused the token: HTTP 401')
})
