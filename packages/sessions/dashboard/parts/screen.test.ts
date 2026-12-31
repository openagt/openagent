import { afterEach, expect, test, vi } from 'vitest'
import { sendToScreen } from './screen.js'

afterEach(() => vi.unstubAllGlobals())

test('what is typed on a live screen is sent one after another, so it arrives in order; the pointer waits for nothing', async () => {
  const sent: string[] = []
  const answers: ((answer: { ok: boolean }) => void)[] = []
  vi.stubGlobal('fetch', (_url: string, { body }: { body: string }) => {
    sent.push(body)
    return new Promise(resolve => answers.push(resolve))
  })
  const [a, b, c] = ['a', 'b', 'c'].map(text => ({ type: 'text', text }))
  const move = { type: 'move', x: 1, y: 2 }
  const first = sendToScreen('p', 'r', a)
  const second = sendToScreen('p', 'r', b)
  void sendToScreen('p', 'r', move)
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent.map(body => JSON.parse(body))).toEqual(expect.arrayContaining([a, move]))
  // The screen refuses the first: the next goes all the same.
  answers[sent.indexOf(JSON.stringify(a))]!({ ok: false })
  expect(await first).toBe(false)
  await vi.waitFor(() => expect(sent).toHaveLength(3))
  expect(JSON.parse(sent[2]!)).toEqual(b)
  answers[2]!({ ok: true })
  expect(await second).toBe(true)
  void sendToScreen('p', 'r', c)
  await vi.waitFor(() => expect(JSON.parse(sent.at(-1)!)).toEqual(c))
})
