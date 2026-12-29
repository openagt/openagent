import { computerRpcClient, rpcClient, serverPart } from '@openagt/ui/module'

/**
 * This package's server part, as its shared parts call it: they are drawn in the pages of other
 * packages too, whose own host (`useModuleHost`) calls their own server part.
 */
export const sessionsServer = computerRpcClient<typeof import('../../src/server.js')>(serverPart('@openagt/sessions-ui'))

/** The same, for what is done to a session, or read, in its project, or in the sessions with none (`SESSIONS_ID`). */
export const projectSessions = rpcClient<typeof import('../../src/server.js')>(serverPart('@openagt/sessions-ui'))
