import { sessionName as named } from '../../src/browser.js'
import type { AgentMeta } from '../../src/rows/row.js'

/**
 * What every list calls a run, by
 * sessions' one rule for it (`sessionName`), so the same run never goes by two names. `undefined`
 * when the run has none of its names yet, and the list says what it has instead.
 */
export function sessionName(agent: Pick<AgentMeta, 'title' | 'intent' | 'branch'>): string | undefined {
  return named({ title: agent.title, prompt: agent.intent }, agent.branch)
}
