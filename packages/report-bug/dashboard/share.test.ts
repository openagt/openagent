import { afterEach, expect, test, vi } from 'vitest'
import { canShare, captureScreen, wasDeclined } from './share.js'
import { canvasOf, fakeStream } from './testing.js'

afterEach(() => vi.unstubAllGlobals())

test('a screen is shared only from a secure address, in a browser that has the prompt', () => {
  const browser = (secure: boolean, prompt: boolean) => {
    vi.stubGlobal('isSecureContext', secure)
    vi.stubGlobal('navigator', { mediaDevices: prompt ? { getDisplayMedia: () => {} } : {} })
    return canShare()
  }
  expect([browser(true, true), browser(false, true), browser(true, false)]).toEqual([true, false, false])
  // A plain http address has no `mediaDevices` at all.
  vi.stubGlobal('navigator', {})
  expect(canShare()).toBe(false)
})

test("a picture of the screen is one frame of what the person picked, at the screen's pixel ratio, the sharing stopped at once", async () => {
  vi.stubGlobal('devicePixelRatio', 2)
  const stream = fakeStream()
  const frame = canvasOf(3840, 2160)
  const picture = await captureScreen(async () => stream, async shared => (expect(shared).toBe(stream), frame))
  expect(picture).toEqual({ canvas: frame, ratio: 2 })
  expect(stream.track.stop).toHaveBeenCalledTimes(1)
})

test('a frame that cannot be taken stops the sharing all the same; a prompt the person closed is told apart', async () => {
  const stream = fakeStream()
  await expect(captureScreen(async () => stream, async () => Promise.reject(new Error('no frame')))).rejects.toThrow('no frame')
  expect(stream.track.stop).toHaveBeenCalledTimes(1)
  const declined = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
  await expect(captureScreen(async () => Promise.reject(declined))).rejects.toBe(declined)
  expect([wasDeclined(declined), wasDeclined(new Error('no frame'))]).toEqual([true, false])
})
