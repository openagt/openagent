import { createPlugins, DISTRIBUTION_ENV, loadHandedDown, type DistributionEntry } from '@openagt/plugins'
import type { RunAgent } from '@openagt/agent-driver'
import type { SessionPlugin } from './plugin.js'

/**
 * The coding agents a run can be on (#2394), by the id a run's options and record name: those the
 * modules of its distribution give sessions (`SessionPlugin`), Claude Code and Codex by its own
 * module (`engine/module.ts`). The engine names none of them: a run on no named agent is on the
 * distribution's first.
 */

/** The coding agents of the distribution handed down to this process, as read last, by the file they were read off. */
let read: { file: string; agents: Promise<RunAgent[]> } | undefined

/**
 * The coding agents of `modules`, else of the distribution handed down to this process
 * ({@link DISTRIBUTION_ENV}), read once for each distribution file; none where none was handed down.
 */
export function codingAgents(modules?: readonly DistributionEntry[], env: NodeJS.ProcessEnv = process.env): Promise<RunAgent[]> {
  if (modules) return agentsOf(modules)
  const file = env[DISTRIBUTION_ENV] ?? ''
  if (read?.file !== file) {
    const agents = loadHandedDown(env).then(handed => (handed ? agentsOf(handed) : []))
    // A distribution that did not load is read again at the next call, not kept as its answer.
    agents.catch(() => {
      if (read?.agents === agents) read = undefined
    })
    read = { file, agents }
  }
  return read.agents
}

/** The coding agents of `modules`, in their order; a second one of an id is left out, and told. */
async function agentsOf(modules: readonly DistributionEntry[]): Promise<RunAgent[]> {
  const plugins = createPlugins(modules)
  const kept = new Map<string, { agent: RunAgent; module: string }>()
  for (const module of await plugins.on<SessionPlugin>()) {
    for (const agent of module.sessions?.agents ?? []) {
      const first = kept.get(agent.id)
      if (first) plugins.report(module.name, 'sessions.agents', new Error(`${first.module} gives a coding agent ${agent.id} already`))
      else kept.set(agent.id, { agent, module: module.name })
    }
  }
  return [...kept.values()].map(({ agent }) => agent)
}

/** A coding agent no module of the distribution gives. */
export class UnknownAgent extends Error {
  constructor(
    readonly id: string | undefined,
    agents: readonly RunAgent[],
  ) {
    super(agents.length === 0 ? `No coding agent was handed down to this process: its distribution (${DISTRIBUTION_ENV}) has none` : `No coding agent is named ${id}: the coding agents are ${agentNames(agents)}.`)
  }
}

/** The ids of `agents`, as a sentence says them: `claude-code and codex`. */
export function agentNames(agents: readonly RunAgent[]): string {
  const ids = agents.map(agent => agent.id)
  return ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : (ids[0] ?? 'none')
}

/** The coding agent named `id`, or the distribution's first when none is named; {@link UnknownAgent} when it has no such one. */
export async function codingAgent(id: string | undefined, modules?: readonly DistributionEntry[]): Promise<RunAgent> {
  const agents = await codingAgents(modules)
  const agent = id === undefined ? agents[0] : agents.find(one => one.id === id)
  if (!agent) throw new UnknownAgent(id, agents)
  return agent
}
