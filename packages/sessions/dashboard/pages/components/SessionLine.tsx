import type { SessionMeta } from '../../../src/rows/row.js'
import { agentOf, useAgents } from '@openagt/sessions/parts'
import { LiveRow } from './ToolCalls.js'

/** What was set up for the agent before it read its prompt, as its card says it. */
export type SessionSetup = { [K in 'workspace' | 'branch' | 'driver']?: SessionMeta[K] | undefined } & {
  /** True for an agent that runs elsewhere (a CI runner): no checkout is made for it on this computer. */
  elsewhere?: boolean | undefined
}

// The chat's last row while the session is being set up, as T3 Code's "Starting Claude": it names
// the step going on now. "Starting session" until the agent has a card, "Creating the session's folder"
// until the card names its branch or its checkout, then "Starting <its coding agent>" until the
// first row after the prompt. The steps are read off the card, which the runner writes as it
// goes. An agent that runs elsewhere has no checkout made here: it says "Starting session" until
// its card names a branch. Once the agent began, the chat has no line for its set-up.
export function SessionLine({ setup }: { setup: SessionSetup }) {
  const agent = agentOf(useAgents(), setup.driver)?.label ?? setup.driver
  const step = setup.branch !== undefined || setup.workspace !== undefined ? `Starting ${agent ?? 'the coding agent'}` : agent !== undefined && !setup.elsewhere ? "Creating the session's folder" : 'Starting session'
  return <LiveRow label={step} />
}
