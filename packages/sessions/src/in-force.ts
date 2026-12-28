import type { DriverModel, PersonalSetup, RunAgent } from '@openagt/agent-driver'
import { readPersonal } from './engine/config.js'
import { agentModels } from './models.js'

// The model and the effort a run is on where none is picked (his ask, 2026-12-01: never "Default",
// which names nothing): what the coding agent's own settings name, else the model it recommends and
// that model's own level. The launcher and a profile's editor show them as picked, and every start
// passes them on, a scheduler's as the launcher's ({@link startsOn}), so what is lit is what runs.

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
  const [models, saved] = await Promise.all([agentModels(agent).catch((): DriverModel[] => []), agent.saved?.(opts).catch(() => undefined)])
  // A model its settings name that it does not list is still the one its run is given.
  const named = saved?.model !== undefined ? (listed(models, saved.model)?.id ?? saved.model) : undefined
  const model = named ?? (models.find(one => one.recommended) ?? models[0])?.id
  const efforts: Record<string, string> = {}
  for (const one of models) {
    const takes = (id: string): boolean => one.efforts?.some(level => level.id === id) ?? false
    const level = saved?.effort(one.resolvedId ?? one.id)
    const own = level !== undefined && takes(level) ? level : one.defaultEffort
    if (own !== undefined && takes(own)) efforts[one.id] = own
  }
  return { ...(model !== undefined ? { model } : {}), efforts }
}

/** What a run on the agent is on: what is picked, and for the part that is not, what `defaults` says. */
export function inForce(picked: InForce, defaults: AgentDefaults): InForce {
  const model = picked.model ?? defaults.model
  const effort = picked.effort ?? (model !== undefined ? defaults.efforts[model] : undefined)
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/** How long a start waits on what the agent runs where nothing is picked: its list of models is kept, so only a start before the first answer waits. */
const DEFAULTS_MS = 8_000

/**
 * What a run on `agent` started in `dir` is on: `picked`, and for the part it leaves out, what the
 * agent runs where nothing is picked ({@link agentDefaults}). An agent that cannot say within
 * `waitMs` runs on whatever it takes by itself: `picked` as it is.
 */
export async function startsOn(agent: RunAgent, picked: InForce, dir: string, waitMs = DEFAULTS_MS): Promise<InForce> {
  if (picked.model !== undefined && picked.effort !== undefined) return picked
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), waitMs)
    timer.unref()
  })
  const defaults = await Promise.race([readPersonal(dir, () => {}).then(personal => agentDefaults(agent, { cwd: dir, personal })), late]).catch(() => undefined)
  clearTimeout(timer)
  return defaults ? inForce(picked, defaults) : picked
}
