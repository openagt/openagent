import type { DriverModel, PersonalSetup, RunAgent } from '@openagt/hooks'

// The model and the effort a run is on where none is picked (his ask, 2026-12-01: never "Default",
// which names nothing): what the coding agent's own settings name, else the model it recommends and
// that model's own level. The launcher shows them as picked, and a start passes them on, so what is
// lit is what runs.

/** A model with the effort it runs at. */
export interface InForce {
  /** By the id a run is given; none where the agent could not list its models and its settings name none. */
  model?: string
  effort?: string
}

/** What a coding agent runs where nothing is picked, and each of its models' own level. */
export interface AgentDefaults {
  model?: string
  /** The effort of each model that takes one, by the model's id. */
  efforts: Record<string, string>
}

/** The model of `models` named `id`, by its id or the full id it runs today. */
function listed(models: readonly DriverModel[], id: string): DriverModel | undefined {
  return models.find(model => model.id === id) ?? models.find(model => model.resolvedId === id)
}

/** What `agent` runs where nothing is picked, in the project in `cwd` or in none. */
export async function agentDefaults(agent: RunAgent, opts: { cwd?: string; personal: PersonalSetup }): Promise<AgentDefaults> {
  const [models, saved] = await Promise.all([agent.models?.().catch((): DriverModel[] => []) ?? [], agent.saved?.(opts).catch(() => undefined)])
  // A model its settings name that it does not list is still the one its run is given.
  const named = saved?.model !== undefined ? (listed(models, saved.model)?.id ?? saved.model) : undefined
  const model = named ?? (models.find(one => one.recommended) ?? models[0])?.id
  const efforts: Record<string, string> = {}
  for (const one of models) {
    const levels = one.efforts ?? []
    const level = saved?.effort(one.resolvedId ?? one.id)
    const own = level !== undefined && levels.includes(level) ? level : one.defaultEffort
    if (own !== undefined && levels.includes(own)) efforts[one.id] = own
  }
  return { ...(model !== undefined ? { model } : {}), efforts }
}

/** What a run on the agent is on: what is picked, and for the part that is not, what `defaults` says. */
export function inForce(picked: InForce, defaults: AgentDefaults): InForce {
  const model = picked.model ?? defaults.model
  const effort = picked.effort ?? (model !== undefined ? defaults.efforts[model] : undefined)
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}
