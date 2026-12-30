import type { TeamCaller } from '@openagt/team'
import type { AccountRotation, AgentAccount, AgentLogins, DriverModel, LoginWho, RunAgent } from '@openagt/agent-driver'
import { accountsOf } from './accounts/given.js'
import type { SessionAccounts } from './plugin.js'
import { OWN_SETUP } from './engine/config.js'

// Which models a coding agent offers, as its driver lists them (`Driver.listModels`) on the account a
// session takes first. Each question starts its CLI, so the answer is kept for each account, and every
// surface that names a model reads it freely. The list changes with a new CLI version, a new login or another account,
// and on its own when a model comes out (#3202), so an old answer is asked again, behind the read
// it answers: a menu opened again never waits on one.

/**
 * What one coding agent offers: its models, and the ones its program ships with where it says
 * (`shipped`, {@link RunAgent.shippedModels}); or why it could not say, `missing` when its CLI is
 * not on the computer, or not one it can run.
 */
export type AgentModels = { models: DriverModel[]; shipped?: DriverModel[] } | { models: []; error: string; missing?: true }

/**
 * What a read of an agent's models is for: asked again (`fresh`), and the account it is asked on: `account` while it
 * has room, else the first with room, of `caller`'s on a machine shared by a team, among the accounts `given` gives
 * sessions beside the agent's own login (account-rotation's); without them, that login.
 */
export interface ModelsRead {
  fresh?: boolean
  caller?: TeamCaller
  account?: string
  given?: SessionAccounts
}

/** Whose account a read is asked on. */
type OnAccount = Pick<ModelsRead, 'caller' | 'account' | 'given'>

/** An agent's models, kept for each account: `read` answers what the account a read's runs take first last said; `fresh` waits for a new answer. */
export interface KeptModels {
  read(opts?: ModelsRead): Promise<DriverModel[]>
}

/** How long an answer is kept before a read asks again behind it. */
export const MODELS_FRESH_MS = 15 * 60_000

/**
 * Keep what a coding agent answers of its models (`ask`), for each account: `whose` names the
 * account a read's runs take first, its caller's on a machine shared by a team, so two teammates on
 * two accounts each read their own (#2523: a free plan's two models are not a pro plan's eight). An
 * answer {@link MODELS_FRESH_MS} old still answers at once, and the agent is asked again behind it:
 * the next read gets what it says then, or the same answer where it could not say. With no answer
 * yet, one that could not say is asked again at the next read, so a CLI installed or logged in since
 * is found; a read with `fresh` forgets every answer, as after an update.
 */
export function keptModels(ask: (on: OnAccount) => Promise<DriverModel[]>, whose: (on: OnAccount) => string = () => '', now: () => number = Date.now): KeptModels {
  const kept = new Map<string, { at: number; answer: Promise<DriverModel[]> }>()
  return {
    read({ fresh = false, ...on } = {}) {
      if (fresh) kept.clear()
      const account = whose(on)
      const known = kept.get(account)
      if (known && now() - known.at < MODELS_FRESH_MS) return known.answer
      const asked = { at: now(), answer: ask(on) }
      if (known) {
        // Not asked again by the reads that come before this answer, nor right after one that failed.
        known.at = asked.at
        asked.answer.then(
          () => {
            if (kept.get(account) === known) kept.set(account, asked)
          },
          () => undefined,
        )
        return known.answer
      }
      kept.set(account, asked)
      asked.answer.catch(() => {
        if (kept.get(account) === asked) kept.delete(account)
      })
      return asked.answer
    },
  }
}

/** The rotation a read's session would be on; none without accounts beside the agent's own login. */
const rotationOn = (logins: AgentLogins, { caller, account, given }: OnAccount): AccountRotation | undefined => given?.rotation(logins, { ...(caller ? { caller } : {}), ...(account !== undefined ? { prefer: account } : {}) })

/** The account of a list a session takes first, as its rotation picks it: none when every one is at a limit. Without a rotation, the agent's own login, where the caller may take it. */
export function firstAccountOf(logins: AgentLogins, on: OnAccount = {}, env: NodeJS.ProcessEnv = process.env): AgentAccount | undefined {
  const rotation = rotationOn(logins, on)
  return rotation ? rotation.first(env) : accountsOf(undefined, logins.list, on.caller, env)[0]
}

/** The account an agent's models are asked on, as a picker names it: its name, and who it is at the agent's service where the agent says. */
export interface ModelsAccount {
  name: string
  email?: string
  plan?: string
}

/** The account {@link agentModels} asks the models on, with who it is (#2523: a model it does not offer names its email); none when every one is at a limit. */
export async function modelsAccountOf(logins: AgentLogins, on: OnAccount = {}, env: NodeJS.ProcessEnv = process.env): Promise<ModelsAccount | undefined> {
  const account = firstAccountOf(logins, on, env)
  if (!account) return undefined
  const who = await logins.whoIs(account, env).catch((): LoginWho => ({}))
  return { name: account.name, ...(who.email !== undefined ? { email: who.email } : {}), ...(who.plan !== undefined ? { plan: who.plan } : {}) }
}

/** Ask an agent its models, through a driver whose rotation starts on the account `on` names. */
async function askModels(agent: RunAgent, on: OnAccount): Promise<DriverModel[]> {
  const accounts = agent.accounts && rotationOn(agent.accounts, on)
  const driver = agent.driver({ env: process.env, personal: OWN_SETUP, ...(accounts ? { accounts } : {}) })
  if (!driver.listModels) throw new Error('this agent cannot list its models')
  return driver.listModels()
}

/** Two accounts, or one signed in again, are told apart by their name and login. */
function accountKey(logins: AgentLogins | undefined, on: OnAccount): string {
  const first = logins && firstAccountOf(logins, on)
  return first ? JSON.stringify([first.name, first.login ?? null, first.accountId ?? null]) : ''
}

/** What each coding agent answered, kept for this process's life: its models by account, and the ones its program ships with, the same for every account. */
const answers = new WeakMap<RunAgent, { models: KeptModels; shipped?: KeptModels }>()

function answersOf(agent: RunAgent): { models: KeptModels; shipped?: KeptModels } {
  const known = answers.get(agent)
  if (known) return known
  const { shippedModels } = agent
  const made = {
    models: keptModels(on => askModels(agent, on), on => accountKey(agent.accounts, on)),
    ...(shippedModels ? { shipped: keptModels(() => shippedModels.call(agent)) } : {}),
  }
  answers.set(agent, made)
  return made
}

/**
 * The models `agent` offers on the account a session takes first, the one picked for it among its
 * person's, as kept ({@link keptModels}). Rejects where it cannot say, with the error's `code`
 * `ENOENT` where its program is not on this computer.
 */
export function agentModels(agent: RunAgent, opts: ModelsRead = {}): Promise<DriverModel[]> {
  return answersOf(agent).models.read(opts)
}

/**
 * What `agent` says it offers, and the models its program ships with when it can say; or why
 * it could not say: in words, and whether its program is missing.
 */
export async function modelsOf(agent: RunAgent, opts: ModelsRead = {}): Promise<AgentModels> {
  const shipped = answersOf(agent).shipped?.read().catch(() => undefined)
  return agentModels(agent, opts).then(
    async models => {
      const ships = await shipped
      return { models, ...(ships !== undefined ? { shipped: ships } : {}) }
    },
    (err: unknown) => ({ models: [], error: err instanceof Error ? err.message : String(err), ...(['ENOENT', 'EACCES'].includes(String((err as NodeJS.ErrnoException).code)) ? { missing: true as const } : {}) }),
  )
}
