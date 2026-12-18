import type { OptionPlaces } from '@openagt/ui/module'
import { FILE_MAX_BYTES, FILE_MAX_SIZE, FILE_NAME_HEADER, FILES_PER_MESSAGE, FILES_ROUTE, fileAddress } from '../src/file-bounds.js'

/**
 * Where the files a message goes with are kept (`composer.files`): this computer's store, which a
 * run here is told their paths from. The message box sends each, its bytes as they are, to the
 * module's route as it comes in, and a chip in the chat downloads a kept one from there.
 */
export const files: { place: 'composer.files'; id: string } & OptionPlaces['composer.files'] = {
  place: 'composer.files',
  id: 'files',
  maxBytes: FILE_MAX_BYTES,
  maxSize: FILE_MAX_SIZE,
  perMessage: FILES_PER_MESSAGE,
  keep: async (_host, file) => {
    // A send that never reached OpenAgent says so, as a call that never did.
    const res = await fetch(FILES_ROUTE, { method: 'POST', headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name), 'content-type': 'application/octet-stream' }, body: file.data }).catch(() => undefined)
    if (res === undefined) return { ok: false, error: 'The file could not be kept: is OpenAgent running?' }
    if (res.status === 401) return { ok: false, error: 'Sign in first.' }
    const answer = (await res.json().catch(() => undefined)) as { ok: true; name: string } | { ok: false; error: string } | undefined
    return answer ?? { ok: false, error: `The file could not be kept (${res.status})` }
  },
  src: fileAddress,
}
