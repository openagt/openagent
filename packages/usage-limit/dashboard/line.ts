import { computerRpcClient, type ModuleHost } from '@openagt/ui/module'
import { MAX_SPEND_OFFSET } from '../src/line.js'

/** The plugin's server part, in no project: the line is this computer's. */
export const server = (host: Pick<ModuleHost, 'callComputer'>) => computerRpcClient<typeof import('../src/server.js')>(host)

export type Saved = { ok: true } | { ok: false; error: string }

/** A save that could not even be asked, as its answer: a failure that says why. */
export function notSaved(err: unknown): { ok: false; error: string } {
  return { ok: false, error: err instanceof Error ? err.message : String(err) }
}

/** The line a typed text means: a number of points held to the reach of the usage card's handle; `undefined` while the text is no number yet (empty, a minus sign alone). */
export function typedLine(raw: string): number | undefined {
  if (raw.trim() === '' || !Number.isFinite(Number(raw))) return undefined
  return Math.min(Math.max(Math.round(Number(raw)), -MAX_SPEND_OFFSET), MAX_SPEND_OFFSET)
}

/** Where automations stop on every account of this computer. */
export const readLine = (host: Pick<ModuleHost, 'callComputer'>): Promise<number> => server(host).line({})

/** Move the line. */
export const saveLine = (host: Pick<ModuleHost, 'callComputer'>, points: number): Promise<Saved> =>
  server(host)
    .saveLine({ points })
    .then((): Saved => ({ ok: true }), notSaved)
