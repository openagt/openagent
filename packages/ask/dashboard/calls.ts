import { rpcClient, type ModuleHost } from '@openagt/ui/module'
import type { Answer, Answers, Answered } from '../src/server.js'

// The module's calls of its own server part (`../src/server.ts`), typed by it, in the project of
// the session that asks. A call that fails throws why.

export type { Answer, Answers, Answered }

const server = (host: ModuleHost) => rpcClient<typeof import('../src/server.js')>(host)

/** Send the person's answer to question `question` that session `sessionId` waits on: what the agent was told, or why nothing was. */
export const sendAnswer = (host: ModuleHost, projectId: string, sessionId: string, question: string, answer: Answers): Promise<Answered> => server(host).answer(projectId, { sessionId, question, ...answer })
