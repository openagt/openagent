import { computerRpcClient, type ModuleHost } from '@openagt/ui/module'

// The module's calls of its own server part (`../src/server.ts`), typed by it: the computer's, in no project.

export type { Pressed, SetUpAsks, VmRead, VmSize, Room, Step, Doing, Warning, WarningsRead } from '../src/server.js'

export const server = (host: Pick<ModuleHost, 'callComputer'>) => computerRpcClient<typeof import('../src/server.js')>(host)
