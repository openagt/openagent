import type { AccountRotation, AgentAccount, AgentLogins, DriverModel, LoginWho, RunAgent, TeamCaller } from '@openagt/hooks'
import { accountRotation } from './accounts/rotation.js'

// Which models a coding agent offers (`RunAgent.models`), as the agent itself answers. An adapter
// asks its agent once per account, so every surface that names a model reads it freely: the list
// changes only with a new CLI version, a new login or another account, and each question starts a
// CLI, so a menu opened again never waits on one.

/**
 * What one coding agent offers: its models, and the ones its program ships with where it says
 * (`shipped`, {@link RunAgent.shippedModels}); or why it could not say, `missing` when its CLI is
 * not on the computer, or not one it can run.
 */
export type AgentModels = { models: DriverModel[]; shipped?: DriverModel[] } | { models: []; error: string; missing?: true }

/** What a read of an agent's models is for: asked again (`fresh`), and the account it is asked on: `account` while it has room, else the first with room, of `caller`'s on a machine shared by a team. */
export interface ModelsRead {
  fresh?: boolean
  caller?: TeamCaller
  account?: string
}

/** Whose account a read is asked on. */
type OnAccount = Pick<ModelsRead, 'caller' | 'account'>

/** An agent's models as asked once per account: `read` answers what the account a read's runs take first said; `fresh` asks again. */
export interface ModelsAsked {
  read(opts?: ModelsRead): Promise<DriverModel[]>
}

/**
 * Ask a coding agent for its models (`ask`), once per account: `whose` names the account a read's
 * runs take first, its caller's on a machine shared by a team, and each account's answer is kept,
 * so two teammates on two accounts each read their own (#2523: a free plan's two models are not a
 * pro plan's eight). An answer that could not say is asked again at the next read, so a CLI
 * installed or logged in since is found; a read with `fresh` asks again whatever any said, as after an update.
 */
export function modelsAskedOnce(ask: (on: OnAccount) => Promise<DriverModel[]>, whose: (on: OnAccount) => string = () => ''): ModelsAsked {
  const kept = new Map<string, Promise<DriverModel[]>>()
  return {
    read({ fresh = false, ...on } = {}) {
      if (fresh) kept.clear()
      const account = whose(on)
      const known = kept.get(account)
      if (known) return known
      const answer = ask(on)
      kept.set(account, answer)
      answer.catch(() => {
        if (kept.get(account) === answer) kept.delete(account)
      })
      return answer
    },
  }
}

/** The rotation a read's session would be on. */
const rotationOn = (logins: AgentLogins, { caller, account }: OnAccount): AccountRotation => accountRotation(logins, { ...(caller ? { caller } : {}), ...(account !== undefined ? { prefer: account } : {}) })

/** The account of a list a session takes first, as its rotation picks it: none when every one is at a limit. */
export function firstAccountOf(logins: AgentLogins, on: OnAccount = {}, env: NodeJS.ProcessEnv = process.env): AgentAccount | undefined {
  return rotationOn(logins, on).first(env)
}

/** The account an agent's models are asked on, as a picker names it: its name, and who it is at the agent's service where the agent says. */
export interface ModelsAccount {
  name: string
  email?: string
  plan?: string
}

/** The account {@link modelsOnAccounts} asks the models on, with who it is (#2523: a model it does not offer names its email); none when every one is at a limit. */
export async function modelsAccountOf(logins: AgentLogins, on: OnAccount = {}, env: NodeJS.ProcessEnv = process.env): Promise<ModelsAccount | undefined> {
  const account = firstAccountOf(logins, on, env)
  if (!account) return undefined
  const who = await logins.whoIs(account, env).catch((): LoginWho => ({}))
  return { name: account.name, ...(who.email !== undefined ? { email: who.email } : {}), ...(who.plan !== undefined ? { plan: who.plan } : {}) }
}

/**
 * An agent's models asked on the account a session takes first, the one picked for it among its
 * person's: `ask` is given the rotation to ask through, which starts on that account. Two
 * accounts, or one signed in again, are told apart by their name and login.
 */
export function modelsOnAccounts(logins: AgentLogins, ask: (accounts: AccountRotation) => Promise<DriverModel[]>): ModelsAsked {
  return modelsAskedOnce(
    on => ask(rotationOn(logins, on)),
    on => {
      const first = firstAccountOf(logins, on)
      return first ? JSON.stringify([first.name, first.login ?? null, first.accountId ?? null]) : ''
    },
  )
}

/**
 * What `agent` says it offers, and the models its program ships with when it can say; or why
 * it could not say: in words, and whether its program is missing.
 */
export async function modelsOf(agent: RunAgent, opts: ModelsRead = {}): Promise<AgentModels> {
  if (!agent.models) return { models: [], error: 'this agent cannot list its models' }
  const shipped = agent.shippedModels?.().catch(() => undefined)
  return agent.models(opts).then(
    async models => {
      const ships = await shipped
      return { models, ...(ships !== undefined ? { shipped: ships } : {}) }
    },
    (err: unknown) => ({ models: [], error: err instanceof Error ? err.message : String(err), ...(['ENOENT', 'EACCES'].includes(String((err as NodeJS.ErrnoException).code)) ? { missing: true as const } : {}) }),
  )
}
