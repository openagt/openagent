import type { AgentLogins } from '@openagt/agent-driver'
import type { LoginWiring } from './wiring.js'

/**
 * Log the person's own login out, with the agent's own logout: their terminal is logged out with it.
 * Why not, when it did not go through.
 */
export async function logOut(logins: AgentLogins, wiring: Pick<LoginWiring, 'env'>): Promise<string | undefined> {
  const given = logins.envLogins.find(name => wiring.env[name])
  if (given !== undefined) return `This login comes from ${given} in the environment: take it out of there to log out.`
  try {
    await logins.logOut(wiring.env)
  } catch (err) {
    return `The logout did not go through: ${err instanceof Error ? err.message : String(err)}`
  }
  return undefined
}
