import { DISTRIBUTION_ENV, type PackagePlugins } from '@openagt/plugins'
import type { AgentProvider } from '@openagt/agent-driver'
import type { SessionPlugin } from './plugin.js'

/**
 * The agent providers a session can be on (#2394), by the id a session's options and record name: those the
 * modules of its distribution give sessions (`SessionPlugin`), Claude Code and Codex by its own
 * module (`engine/module.ts`). The engine names none of them: a session on no named agent is on the
 * distribution's first.
 */

/** The agent providers the modules of `plugins` give sessions, in their order; a second one of an id is left out, and told. */
export async function agentProviders(plugins: PackagePlugins): Promise<AgentProvider[]> {
  const kept = new Map<string, { agent: AgentProvider; module: string }>()
  for (const module of await plugins.on<SessionPlugin>()) {
    for (const agent of module.sessions?.agents ?? []) {
      const first = kept.get(agent.id)
      if (first) plugins.report(module.name, 'sessions.agents', new Error(`${first.module} gives an agent provider ${agent.id} already`))
      else kept.set(agent.id, { agent, module: module.name })
    }
  }
  return [...kept.values()].map(({ agent }) => agent)
}

/** An agent provider no module of the distribution gives. */
export class UnknownAgent extends Error {
  constructor(
    readonly id: string | undefined,
    agents: readonly AgentProvider[],
  ) {
    super(agents.length === 0 ? `No agent provider was handed down to this process: its distribution (${DISTRIBUTION_ENV}) has none` : `No agent provider is named ${id}: the agent providers are ${agentNames(agents)}.`)
  }
}

/** The ids of `agents`, as a sentence says them: `claude-code and codex`. */
export function agentNames(agents: readonly AgentProvider[]): string {
  const ids = agents.map(agent => agent.id)
  return ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : (ids[0] ?? 'none')
}

/** The agent provider of `plugins` named `id`, or the first when none is named; {@link UnknownAgent} when they have no such one. */
export async function agentProvider(plugins: PackagePlugins, id: string | undefined): Promise<AgentProvider> {
  const agents = await agentProviders(plugins)
  const agent = id === undefined ? agents[0] : agents.find(one => one.id === id)
  if (!agent) throw new UnknownAgent(id, agents)
  return agent
}
