import { computerRpcClient, type ModuleHost } from '@openagt/ui/module'
import type { Limits, SavedLimits, Scope } from '../src/limits.js'

/** The plugin's server part, in no project: the limits are this computer's. */
const server = (host: Pick<ModuleHost, 'callComputer'>) => computerRpcClient<typeof import('../src/server.js')>(host)

export type Saved = { ok: true } | { ok: false; error: string }

/** The limits a person changed, by what they are on. */
export const readLimits = (host: Pick<ModuleHost, 'callComputer'>): Promise<SavedLimits> => server(host).limits({})

/** Change limits on `scope`: a change that is refused, or could not even be asked, answers why. */
export const saveLimits = (host: Pick<ModuleHost, 'callComputer'>, scope: Scope, limits: Partial<Limits>): Promise<Saved> =>
  server(host)
    .saveLimits({ scope, limits })
    .then(
      (): Saved => ({ ok: true }),
      (err: unknown): Saved => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
