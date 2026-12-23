import { expect, test, vi } from 'vitest'
import type { ModuleCallResult } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import { images } from './images.js'

test('an image is kept through the server part, its kind and its bytes in base64 as it has them, one longer than a call to `fromCharCode` takes too', async () => {
  const callComputer = vi.fn(async (_name: string, _input: object): Promise<ModuleCallResult> => ({ ok: true, output: { ok: true, name: 'kept.png' } }))
  const bytes = Uint8Array.from({ length: 200_000 }, (_, at) => at % 251)
  expect(await images.keep(fakeHost('@openagt/agent-driver', { callComputer }), { name: 'shot.png', data: new File([bytes], 'shot.png', { type: 'image/png' }) })).toEqual({ ok: true, name: 'kept.png' })
  expect(callComputer).toHaveBeenCalledWith('keepImage', { type: 'image/png', data: Buffer.from(bytes).toString('base64') })
})
