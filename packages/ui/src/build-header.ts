/**
 * The header that carries the build the dashboard serves (`dashboard/build-id.ts`), on every answer of
 * the RPC mount; the page reads it (`dashboard/lib/build-watch.ts`). Shared by both sides, so it holds
 * nothing of Node's.
 */
export const BUILD_HEADER = 'x-openagent-build'

/** The `<meta>` of the page that names the build it was served as (`dashboard/page.ts`): the same one {@link BUILD_HEADER} says. */
export const BUILD_META = 'openagent-build'

/**
 * The header a call that changes something names itself with: the same each time the page sends it, so
 * OpenAgent does once what is sent again because its answer was lost on the way.
 */
export const CALL_HEADER = 'x-openagent-call'
