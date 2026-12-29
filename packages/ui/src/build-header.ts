/**
 * The header that carries the build the dashboard serves (`dashboard/build-id.ts`), on every answer of
 * the RPC mount; the page reads it (`dashboard/lib/build-watch.ts`). Shared by both sides, so it holds
 * nothing of Node's.
 */
export const BUILD_HEADER = 'x-openagent-build'
