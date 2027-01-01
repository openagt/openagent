import { UNREACHABLE_SAID } from '@openagt/ui/module'
import { FILE_MAX_BYTES, FILES_PER_MESSAGE } from '@openagt/agent-driver/browser'
import { FILE_NAME_HEADER, FILES_ROUTE, fileAddress } from '../src/in-dashboard/file-address.js'
import type { Kept } from './images.js'

/**
 * Where the files a message goes with are kept: this computer's store, which a
 * session here is told their paths from. The message box sends each, its bytes as they are, to the
 * package's route as it comes in, and a chip in the chat downloads a kept one from there.
 */
export const files = {
  maxBytes: FILE_MAX_BYTES,
  perMessage: FILES_PER_MESSAGE,
  /** Keep `file` as it is: the name a message names it by, or why it was not kept, in words. */
  keep: async (file: { name: string; data: Blob }): Promise<Kept> => {
    // A send that never reached OpenAgent says so, as a call that never did.
    const res = await fetch(FILES_ROUTE, { method: 'POST', headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name), 'content-type': 'application/octet-stream' }, body: file.data }).catch(() => undefined)
    if (res === undefined) return { ok: false, error: `Could not attach the file. ${UNREACHABLE_SAID}` }
    if (res.status === 401) return { ok: false, error: 'Sign in first.' }
    const answer = (await res.json().catch(() => undefined)) as { ok: true; name: string } | { ok: false; error: string } | undefined
    return answer ?? { ok: false, error: `Could not attach the file (${res.status})` }
  },
  /** Where a kept one downloads from. */
  src: fileAddress,
}
