import { computerRpcClient, rpcClient, serverPart } from '@openagt/ui/module'
import type { ComputerRpcClient, RpcClient } from '@openagt/ui/rpc'

type Server = typeof import('../../src/in-dashboard/server.js')

/**
 * This package's server part, as its shared parts call it: they are drawn in the pages of other
 * packages too, whose own host (`useModuleHost`) calls their own server part.
 */
export const sessionsServer: ComputerRpcClient<Server> = computerRpcClient<Server>(serverPart('@openagt/sessions'))

/** The same, for what is done to a session, or read, in its project, or in the sessions with none (`SESSIONS_ID`). */
export const projectSessions: RpcClient<Server> = rpcClient<Server>(serverPart('@openagt/sessions'))
