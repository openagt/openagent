// The reads a page asks at the same moment go to the daemon as one request, `POST /_rpc/_batch`
// (dashboard/lib/rpc.ts), sent `[[name, args], ...]`; the daemon asks them all at once and answers
// each on a line of its own the moment it is ready (dashboard/rpc-serve.ts), so a slow read keeps
// none of the others waiting. Each line says how long the daemon took over its call, so a page far
// from the daemon tells the daemon's time from the network's. Shared by both sides, so it holds
// nothing of Node's.

/** Where the reads asked together go, past the RPC prefix. No RPC is named so: their names start with a letter. */
export const RPC_BATCH = '_batch'

/** The most calls one batch carries. */
export const BATCH_MOST = 200

/** One answer of a batch, as its line carries it. */
export interface BatchAnswer {
  /** The place of its call in the batch. */
  at: number
  /** The status it would have had as a request of its own. */
  status: number
  /**
   * How long the daemon took to answer it, in whole milliseconds from the moment the batch's calls
   * were asked, all at once: what the call cost on the daemon, apart from the network on either side.
   */
  ms: number
  /** Its body, JSON as such a request's (`{ ret }` or `{ error }`). */
  body: string
}

/**
 * One answer's line: `<at> <status> <ms> <body>`. JSON written by `JSON.stringify` holds no line
 * break, so the line ends where the answer does.
 */
export function batchLine({ at, status, ms, body }: BatchAnswer): string {
  return `${at} ${status} ${ms} ${body}\n`
}

/** The answer a line carries; none for a line that is not one. */
export function parseBatchLine(line: string): BatchAnswer | undefined {
  const head = /^(\d+) (\d{3}) (\d+) /.exec(line)
  if (!head) return undefined
  return { at: Number(head[1]), status: Number(head[2]), ms: Number(head[3]), body: line.slice(head[0].length) }
}
