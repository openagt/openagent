import { expect, test, vi } from 'vitest'
import { images } from './images.js'

const keepImage = vi.hoisted(() => vi.fn(async (_input: object) => ({ ok: true, name: 'kept.png' })))
vi.mock('./parts/server.js', () => ({ sessionsServer: { keepImage } }))

test('an image is kept through the server part, its kind and its bytes in base64 as it has them, one longer than a call to `fromCharCode` takes too', async () => {
  const bytes = Uint8Array.from({ length: 200_000 }, (_, at) => at % 251)
  expect(await images.keep(new File([bytes], 'shot.png', { type: 'image/png' }))).toEqual({ ok: true, name: 'kept.png' })
  expect(keepImage).toHaveBeenCalledWith({ type: 'image/png', data: Buffer.from(bytes).toString('base64') })
})
