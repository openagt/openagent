import { sessionName, type ModuleSession } from '@openagt/sessions/parts'
import type { HoldingSession } from '../../src/module.js'

/** The session behind a claim, named as every list of sessions names it ({@link sessionName}). */
export function holdingSession(session: ModuleSession | undefined): HoldingSession | undefined {
  if (!session) return undefined
  const name = sessionName({ ...(session.title ? { title: session.title } : {}), ...(session.ask ? { intent: session.ask } : {}), ...(session.name ? { branch: session.name } : {}) })
  return { id: session.id, ...(name ? { name } : {}) }
}
