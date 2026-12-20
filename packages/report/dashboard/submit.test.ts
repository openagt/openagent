import { expect, test, vi } from 'vitest'
import { PART_MAX } from '../src/limits.js'
import type { Outcome } from '../src/server.js'
import type { Attachment } from './draft.js'
import { base64Of, submit, type Server } from './submit.js'

const POSTED: Outcome = { state: 'posted', url: 'https://github.com/openagt/openagent/issues/2791', number: 2791, as: 'suleimansh' }
const report = { title: 'The Designs tab is empty', text: 'It says no design.', page: '/shop/designs', browser: 'Chrome 143 on macOS', window: '1280×800' }
const attachment = (kind: Attachment['kind'], label: string, blob: Blob): Attachment => ({ id: label, kind, label, blob, url: `blob:${label}` })
const noPause = async () => {}

/** A server part that keeps what it was sent, and answers a post as `outcomes` say, one per ask. */
function fakeServer(outcomes: (Outcome | Error)[] = [POSTED]) {
  const staged: { post: string; type?: string; file?: string; bytes: number }[] = []
  const answer = async () => {
    const next = outcomes.length > 1 ? outcomes.shift()! : outcomes[0]!
    if (next instanceof Error) throw next
    return next
  }
  const server = {
    account: vi.fn(),
    begin: vi.fn(async () => ({ post: 'report-1' })),
    stage: vi.fn(async (input: { post: string; type?: string; file?: string; data: string }) => {
      const { data, ...rest } = input
      staged.push({ ...rest, bytes: atob(data).length })
      return { file: input.file ?? `${input.type === 'image/png' ? 'picture' : 'video'}-${new Set(staged.map(each => each.file ?? each.type)).size}.bin` }
    }),
    post: vi.fn(answer),
    outcome: vi.fn(answer),
  }
  return { server: server as unknown as Server, calls: server, staged }
}

test('bytes are sent in base64, whatever they are and however many', () => {
  expect(base64Of(new Uint8Array([0, 255, 16, 128]))).toBe('AP8QgA==')
  const many = new Uint8Array(100_000).fill(65)
  expect(atob(base64Of(many)).length).toBe(100_000)
})

test('a report is begun, each file staged in order, then posted with what the panel showed and each picture’s word', async () => {
  const { server, calls, staged } = fakeServer()
  const outcome = await submit(server, report, [attachment('picture', 'Area', new Blob(['a picture'], { type: 'image/png' })), attachment('video', '0:42', new Blob(['a video'], { type: 'video/webm' }))], noPause)
  expect(outcome).toEqual(POSTED)
  expect(staged).toEqual([
    { post: 'report-1', type: 'image/png', bytes: 9 },
    { post: 'report-1', type: 'video/webm', bytes: 7 },
  ])
  expect(calls.post).toHaveBeenCalledWith({ post: 'report-1', ...report, alts: ['Area', ''] })
  expect(calls.outcome).not.toHaveBeenCalled()
})

test('a file larger than a call carries goes in parts of 3 MB, each after the first naming the file', async () => {
  const { server, staged } = fakeServer()
  await submit(server, report, [attachment('video', '1:58', new Blob([new Uint8Array(2 * PART_MAX + 5)], { type: 'video/mp4' }))], noPause)
  expect(staged).toEqual([
    { post: 'report-1', type: 'video/mp4', bytes: PART_MAX },
    { post: 'report-1', file: 'video-1.bin', bytes: PART_MAX },
    { post: 'report-1', file: 'video-1.bin', bytes: 5 },
  ])
})

test('a post under way is asked about until it ended, a second apart', async () => {
  const { server, calls } = fakeServer([{ state: 'posting' }, { state: 'posting' }, { state: 'posting' }, POSTED])
  const pause = vi.fn(async () => {})
  expect(await submit(server, report, [], pause)).toEqual(POSTED)
  expect(calls.post).toHaveBeenCalledTimes(1)
  expect(calls.outcome).toHaveBeenCalledTimes(3)
  expect(pause.mock.calls).toEqual([[1000], [1000], [1000]])
})

test('a file that cannot be staged posts nothing, and says why', async () => {
  const { server, calls } = fakeServer()
  calls.stage.mockRejectedValue(new Error('GitHub takes pictures and videos of at most 10 MB each.'))
  expect(await submit(server, report, [attachment('picture', 'Page', new Blob(['x'], { type: 'image/png' }))], noPause)).toEqual({ state: 'failed', error: 'GitHub takes pictures and videos of at most 10 MB each.' })
  expect(calls.post).not.toHaveBeenCalled()
})

test('a Post whose answer was lost is asked about, never sent again: posted all the same, or nothing posted', async () => {
  const arrived = fakeServer([new Error('Failed to fetch'), { state: 'posting' }, POSTED])
  expect(await submit(arrived.server, report, [], noPause)).toEqual(POSTED)
  expect(arrived.calls.post).toHaveBeenCalledTimes(1)
  const lost = fakeServer([new Error('Failed to fetch'), { state: 'unknown' }])
  expect(await submit(lost.server, report, [], noPause)).toEqual({ state: 'failed', error: 'OpenAgent could not be reached: nothing was posted.' })
})

test('when OpenAgent started again while it posted, the person is told to look before posting again', async () => {
  const { server } = fakeServer([{ state: 'posting' }, { state: 'unknown' }])
  expect(await submit(server, report, [], noPause)).toEqual({ state: 'failed', error: 'OpenAgent did not say how the post ended: look at the issues of openagt/openagent before you post it again.' })
})
