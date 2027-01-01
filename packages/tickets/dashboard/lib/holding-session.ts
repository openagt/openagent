import { sessionName, type ModuleAgent } from '@openagt/sessions/parts'
import type { HoldingSession } from '../../src/module.js'

/** The session behind a claim, named as every list of sessions names it ({@link sessionName}). */
export function holdingSession(agent: ModuleAgent | undefined): HoldingSession | undefined {
  if (!agent) return undefined
  const name = sessionName({ ...(agent.title ? { title: agent.title } : {}), ...(agent.ask ? { intent: agent.ask } : {}), ...(agent.name ? { branch: agent.name } : {}) })
  return { id: agent.id, ...(name ? { name } : {}) }
}
