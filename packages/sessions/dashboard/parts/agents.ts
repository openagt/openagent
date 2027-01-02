import type { AgentCalls, DriverEffort } from '@openagt/agent-driver/browser'
import { useLoaded } from '@openagt/ui/module'
import type { AgentOffered } from '../../src/in-dashboard/server.js'
import { sessionsServer } from './server.js'

// The agent providers as each says itself: its name, its mark, its models and how its calls read,
// for every page that shows a session. A session's record names its agent by id, and these read
// what that agent says of it. Asked once and remembered for the page's life, so every row that
// names a model shows its name from its first frame.

export type { AgentOffered }

/** The agent providers of the distribution, in its order; `undefined` until OpenAgent has answered. Asked again as `again` changes: one was installed. */
export function useAgents(again = 0): AgentOffered[] | undefined {
  return useLoaded<AgentOffered[] | undefined>(() => sessionsServer.agents({}), undefined, [again], { remember: 'agents-said', stored: true })
}

/** The agent a session's record names, by its id; none for one the distribution does not have. */
export function agentOf(agents: readonly AgentOffered[] | undefined, id: string | undefined): AgentOffered | undefined {
  return id === undefined ? undefined : agents?.find(agent => agent.id === id)
}

/** How the calls of a session on the agent its record names read in the chat; none until OpenAgent has answered, or for an agent that words none. */
export function useSessionCalls(id: string | undefined): AgentCalls | undefined {
  return agentOf(useAgents(), id)?.calls
}

/** A model as its agent lists it, by its id or by the full id it runs today. */
function listed(agent: AgentOffered | undefined, id: string) {
  const models = agent?.models.models ?? []
  return models.find(m => m.id === id) ?? models.find(m => m.resolvedId === id)
}

/**
 * A model's name as its agent shows it ("Opus 5.5" for `opus`). A model the agent does not list,
 * or an agent not answered yet, is named by the id itself: that is what the session was given or ran.
 */
export function modelName(agent: AgentOffered | undefined, id: string): string {
  return listed(agent, id)?.name ?? id
}

/** A model's name as whichever agent lists it, for a reader that does not know which agent ran it (a subagent says only its model). */
export function anyModelName(agents: readonly AgentOffered[] | undefined, id: string): string {
  for (const agent of agents ?? []) {
    const name = listed(agent, id)?.name
    if (name !== undefined) return name
  }
  return id
}

/** How much conversation the model holds, by its agent's own word; `undefined` for one nobody has said it of. */
export function modelContextWindow(agent: AgentOffered | undefined, id: string | undefined): number | undefined {
  return id === undefined ? undefined : listed(agent, id)?.contextWindow
}

/**
 * The Context card's total: the model's window, or the session's cap where that is less, as its
 * agent compacts the conversation there. A window nobody said stays unsaid: the cap alone may be
 * more than the model holds.
 */
export function cappedWindow(window: number | undefined, cap: number | undefined): number | undefined {
  return window !== undefined && cap !== undefined ? Math.min(window, cap) : window
}

/** An agent provider as a module offers it for a pick: its id (`value`), its name, its models by their names with their levels of effort, and why it lists none. */
export interface AgentProvider {
  value: string
  label: string
  /** Its mark, as SVG markup in the text's colour. */
  logo?: string
  /** Its models, each with the levels of effort it takes, in the agent's order: none for a model that takes none. */
  models: { value: string; label: string; efforts?: readonly DriverEffort[]; /** Its provider may use what is sent to it to improve the model. */ mayTrain?: true }[]
  modelsNote?: string
  /** Its program is not on this computer. */
  missing?: true
}

/**
 * Every agent provider with the models it lists (#1902), for a module that lets a person pick one
 * or names the one a session was on, so what it says is what the agent says. Asked again as `again` changes ({@link useAgents}).
 */
export function useAgentProviders(again = 0): AgentProvider[] {
  return (useAgents(again) ?? []).map(agent => ({
    value: agent.id,
    label: agent.label,
    ...(agent.logo !== undefined ? { logo: agent.logo } : {}),
    models: agent.models.models.map(m => ({ value: m.id, label: m.name, ...(m.efforts !== undefined && m.efforts.length > 0 ? { efforts: m.efforts } : {}), ...(m.mayTrain ? { mayTrain: true as const } : {}) })),
    ...('error' in agent.models && agent.models.missing ? { missing: true as const } : {}),
    ...('error' in agent.models ? { modelsNote: agent.models.missing ? `${agent.label} is not installed.` : agent.models.error } : agent.models.models.length === 0 ? { modelsNote: 'No models listed' } : {}),
  }))
}

/** Whether each session started on this computer is named as it starts (a setting of the sessions package's): a list holds a new session's place for its name. */
export function useNamesSessions(): boolean {
  return useLoaded<boolean>(() => sessionsServer.naming({}), true, [], { remember: 'name-sessions', stored: true })
}
