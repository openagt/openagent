import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { LIMITS, isScope, limitsIn, type Limits, type SavedLimits } from './limits.js'

// automation-usage-limits's server part (`@openagt/ui/rpc`): the limits its Settings entry reads and changes, in no
// project, since they are this computer's.

/** The limits a person changed, by what they are on ({@link LIMITS}). */
export const limits = read((host: RpcComputerHost, _input: object): Promise<SavedLimits> => host.settings.get(LIMITS))

/** Saves go one at a time: each is written beside the ones there. */
let last: Promise<unknown> = Promise.resolve()

/** Change limits on `scope`, each given one whole; the others stay. */
export const saveLimits = act(async (host: RpcComputerHost, { scope, limits }: { scope: string; limits: Partial<Limits> }): Promise<null> => {
  const changed = limitsIn(limits)
  if (!isScope(scope) || Object.keys(changed).length === 0 || Object.keys(changed).length !== Object.keys(limits).length) throw new Error('these are no limits on accounts')
  const save = async (): Promise<void> => {
    const saved = await host.settings.get(LIMITS)
    await host.settings.set(LIMITS, { ...saved, [scope]: { ...saved[scope], ...changed } })
  }
  await (last = last.then(save, save))
  return null
})
