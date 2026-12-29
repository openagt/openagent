import { runName as named } from '@openagt/sessions/browser'
import type { AgentMeta } from '@openagt/sessions'

/**
 * What every list calls a run (the sidebar's Log, the Overview's "Waiting on human"), by
 * sessions' one rule for it (`runName`), so the same run never goes by two names. `undefined`
 * when the run has none of its names yet, and the list says what it has instead.
 */
export function runName(agent: Pick<AgentMeta, 'title' | 'intent' | 'branch'>): string | undefined {
  return named({ title: agent.title, prompt: agent.intent }, agent.branch)
}
