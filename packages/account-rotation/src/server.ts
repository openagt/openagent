import { callerEnv } from '@openagt/team'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { addingAll } from './adding.js'
import { accountRotation } from './answer.js'
import { addingWiring } from './wiring.js'

// account-rotation's server part (`@openagt/ui/rpc`): what the presses on the coding agent accounts card do with the
// accounts added beside each agent's own login, in no project, since they are this computer's. What a caller sends is
// checked here, whatever its type says: it comes from a page.

export type { AddingNow } from './adding.js'

/** The environment of the caller, on a machine shared by a team: what is changed in it is theirs. */
function envFor(host: RpcComputerHost): NodeJS.ProcessEnv {
  return { ...process.env, ...callerEnv(host.caller) }
}

/** The commands of `account-rotation` that a press on the accounts card runs. */
const ACCOUNT_CHANGES = new Set(['add', 'add-code', 'add-cancel', 'remove', 'rename', 'share'])

/** Change the accounts as `account-rotation` does, such as `['rename', 'claude', 'work', 'home']`; `code` is the sign-in's, which `add-code` hands over: `changeAccounts`. */
export const changeAccounts = act(async (host: RpcComputerHost, input: { args: string[]; code?: string }): Promise<unknown> => {
  if (!Array.isArray(input?.args) || !input.args.every(arg => typeof arg === 'string') || !ACCOUNT_CHANGES.has(input.args[0] ?? '')) throw new Error('No such change of the accounts.')
  const answer = await accountRotation(input.args, { plugins: { ...host.plugins, settings: host.settings }, env: envFor(host), ...(typeof input.code === 'string' ? { input: input.code } : {}) })
  if (!answer.ok) throw new Error(answer.error)
  return answer.output
})

/** How adding stands for each list, where to sign in and why the last one did not go through: `adding`. */
export const adding = read((host: RpcComputerHost, _input: object) => addingAll(addingWiring(host.plugins, envFor(host))))
