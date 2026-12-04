// The reads a page asks at the same moment go to the daemon as one request, `POST /_rpc/_batch`
// (dashboard/lib/rpc.ts), sent `[[name, args], ...]`; the daemon asks them all at once and answers
// each on a line of its own the moment it is ready (dashboard/rpc-serve.ts), so a slow read keeps
// none of the others waiting. Shared by both sides, so it holds nothing of Node's.

/** Where the reads asked together go, past the RPC prefix. No RPC is named so: their names start with a letter. */
export const RPC_BATCH = '_batch'

/** The most calls one batch carries. */
export const BATCH_MOST = 200

/**
 * One answer's line: the place of its call in the batch, the status it would have had as a request
 * of its own, and its body, JSON as such a request's (`{ ret }` or `{ error }`). JSON written by
 * `JSON.stringify` holds no line break, so the line ends where the answer does.
 */
export function batchLine(at: number, status: number, body: string): string {
  return `${at} ${status} ${body}\n`
}

/** The answer a line carries; none for a line that is not one. */
export function parseBatchLine(line: string): { at: number; status: number; body: string } | undefined {
  const head = /^(\d+) (\d{3}) /.exec(line)
  if (!head) return undefined
  return { at: Number(head[1]), status: Number(head[2]), body: line.slice(head[0].length) }
}
