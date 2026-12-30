import { computerRpcClient, type ModuleHost } from '@openagt/ui/module'

/** The plugin's server part, in no project: the line is this computer's. */
const server = (host: Pick<ModuleHost, 'callComputer'>) => computerRpcClient<typeof import('../src/server.js')>(host)

export type Saved = { ok: true } | { ok: false; error: string }

/** Where automations stop on every account of this computer, in points from an even pace. */
export const readLine = (host: Pick<ModuleHost, 'callComputer'>): Promise<number> => server(host).line({})

/** Move the line: a move that is refused, or could not even be asked, answers why. */
export const saveLine = (host: Pick<ModuleHost, 'callComputer'>, points: number): Promise<Saved> =>
  server(host)
    .saveLine({ points })
    .then(
      (): Saved => ({ ok: true }),
      (err: unknown): Saved => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
