import { computerRpcClient, serverPart } from '@openagt/ui/module'

/**
 * This package's server part, as its shared parts call it: they are drawn in the pages of other
 * packages too, whose own host (`useModuleHost`) calls their own server part.
 */
export const sessionsServer = computerRpcClient<typeof import('../../src/server.js')>(serverPart('@openagt/sessions'))
