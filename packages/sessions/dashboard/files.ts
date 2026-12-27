import { UNREACHABLE_SAID, type OptionPlaces } from '@openagt/ui/module'
import { FILE_MAX_BYTES, FILES_PER_MESSAGE } from '@openagt/agent-driver/browser'
import { FILE_NAME_HEADER, FILES_ROUTE, fileAddress } from '../src/file-address.js'

/**
 * Where the files a message goes with are kept (`composer.attachments`): this computer's store, which a
 * run here is told their paths from. The message box sends each, its bytes as they are, to the
 * module's route as it comes in, and a chip in the chat downloads a kept one from there.
 */
export const files: { place: 'composer.attachments'; id: string } & OptionPlaces['composer.attachments'] = {
  place: 'composer.attachments',
  id: 'files',
  maxBytes: FILE_MAX_BYTES,
  perMessage: FILES_PER_MESSAGE,
  keep: async (_host, file) => {
    // A send that never reached OpenAgent says so, as a call that never did.
    const res = await fetch(FILES_ROUTE, { method: 'POST', headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name), 'content-type': 'application/octet-stream' }, body: file.data }).catch(() => undefined)
    if (res === undefined) return { ok: false, error: `The file could not be kept. ${UNREACHABLE_SAID}` }
    if (res.status === 401) return { ok: false, error: 'Sign in first.' }
    const answer = (await res.json().catch(() => undefined)) as { ok: true; name: string } | { ok: false; error: string } | undefined
    return answer ?? { ok: false, error: `The file could not be kept (${res.status})` }
  },
  src: fileAddress,
}
