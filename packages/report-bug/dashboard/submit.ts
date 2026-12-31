import type { ComputerRpcClient } from '@openagt/ui/rpc'
import { PART_MAX } from '../src/limits.js'
import { REPOSITORY } from '../src/repository.js'
import type { Outcome, Report } from '../src/server.js'
import type { Attachment } from './draft.js'

// Posting a report from the page: its files go to the server a part at a time, then Post starts
// `gh` there and the page asks how it ended, since an upload takes longer than a call may. Asked
// by the report's id, so a call whose answer was lost never posts it twice.

/** The report-bug plugin's server part, as the page calls it. */
export type Server = ComputerRpcClient<typeof import('../src/server.js')>

/** How a post ended: never still under way. A failed one may be `unsure`: nobody knows whether the issue was made. */
export type Ended = Exclude<Outcome, { state: 'posting' | 'unknown' }> & { unsure?: true }

/** How often the page asks how the post goes, and for how long: `gh` is given five minutes. */
const ASK_EVERY_MS = 1000
const ASK_FOR_MS = 6 * 60_000

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Bytes in base64, a piece at a time: a call with every byte as an argument overflows the stack. */
export function base64Of(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

/**
 * Post `report` with `attachments`, and answer how it ended. Nothing is thrown: what goes wrong on
 * the way is a post that failed, said in words for the person.
 */
export async function submit(server: Server, report: Omit<Report, 'post' | 'alts'>, attachments: readonly Attachment[], pause: (ms: number) => Promise<void> = wait): Promise<Ended> {
  let post: string
  try {
    post = (await server.begin({})).post
    for (const attachment of attachments) {
      let file: string | undefined
      for (let at = 0; at === 0 || at < attachment.blob.size; at += PART_MAX) {
        const data = base64Of(new Uint8Array(await attachment.blob.slice(at, at + PART_MAX).arrayBuffer()))
        file = (await server.stage(file === undefined ? { post, type: attachment.blob.type, data } : { post, file, data })).file
      }
    }
  } catch (err) {
    return { state: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
  // An answer that got lost says nothing of the post: the server is asked how it went.
  let outcome: Outcome | undefined = await server.post({ post, ...report, alts: attachments.map(attachment => (attachment.kind === 'picture' ? attachment.label : '')) }).catch(() => undefined)
  const accepted = outcome !== undefined
  for (let asked = 0; (outcome === undefined || outcome.state === 'posting') && asked < ASK_FOR_MS; asked += ASK_EVERY_MS) {
    await pause(ASK_EVERY_MS)
    outcome = await server.outcome({ post }).catch(() => undefined)
  }
  if (outcome?.state === 'posted' || outcome?.state === 'failed') return outcome
  if (outcome?.state === 'unknown' && !accepted) return { state: 'failed', error: 'Could not reach OpenAgent: nothing was posted.' }
  return { state: 'failed', unsure: true, error: `The report may have been posted: check the issues of ${REPOSITORY} before you post it again.` }
}
