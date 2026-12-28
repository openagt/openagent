import { NAME_RUNS } from '@openagt/hooks'
import type { AgentCalls, DriverModel } from '@openagt/agent-driver'
import { distributionHooks, distributionSettings } from '../distribution-hooks.js'
import { contextHost } from './context.js'

// What a run's agent says of itself (`run.agent`, #2394), for every page that shows a run: its
// name, its mark, its models and how its calls read, read off the distribution's coding agents.
// The shell names none of them. Whether runs are named as they start (the catalog's setting), so a
// list says a name is coming.

/** What one coding agent offers: its models, or why it could not say; `missing` when its program is not on this computer. */
export type AgentModelsSaid = { models: DriverModel[] } | { models: []; error: string; missing?: true }

/** A coding agent, as it says itself. */
export interface AgentSaid {
  /** What a run's record names it by. */
  id: string
  /** Its name for a person. */
  label: string
  /** Its mark, as SVG markup in the text's colour. */
  logo?: string
  models: AgentModelsSaid
  /** How its tool calls read in the chat. */
  calls?: AgentCalls
}

/** The coding agents of the distribution, in its order, each with the models a run on this computer can be on. */
export async function onCodingAgents(): Promise<AgentSaid[]> {
  const host = contextHost()
  const agents = await (await distributionHooks()).agents()
  return Promise.all(
    agents.map(async (agent): Promise<AgentSaid> => {
      const models: AgentModelsSaid = host.models
        ? await host.models(agent.id).then(
            listed => ({ models: listed }),
            (err: unknown) => ({ models: [] as [], error: err instanceof Error ? err.message : String(err), ...(['ENOENT', 'EACCES'].includes(String((err as NodeJS.ErrnoException).code)) ? { missing: true as const } : {}) }),
          )
        : { models: [], error: 'this computer lists no models' }
      return { id: agent.id, label: agent.label, ...(agent.logo !== undefined ? { logo: agent.logo } : {}), models, ...(agent.calls !== undefined ? { calls: agent.calls } : {}) }
    }),
  )
}

/** Whether each run started on this computer is named as it starts: a list says "naming…" until its name is in. */
export async function onNamesRuns(): Promise<boolean> {
  return (await distributionSettings()).get(NAME_RUNS).catch(() => true)
}
