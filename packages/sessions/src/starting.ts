/**
 * How long a session just started counts as starting: it has its id, and is still making its
 * checkout, so no card names its process yet. Its page reads it often for that long, and a Stop
 * pressed in it waits as long for the process (`engine/host.ts`). Browser-safe.
 */
export const STARTING_AT_MOST_MS = 30_000
