// The model and the effort a session is on where none is picked (his ask, 2026-12-01: never "Default",
// which names nothing): what the agent provider's own settings name, else the model it recommends and
// that model's own level. The launcher and a profile's editor show them as picked, and every start
// passes them on, a scheduler's as the launcher's (`starts-on.ts`), so what is lit is what runs.

/** A model with the effort it runs at. */
export interface InForce {
  /** By the id a session is given; none where the agent could not list its models and its settings name none. */
  model?: string
  effort?: string
}

/** What an agent provider runs where nothing is picked, and each of its models' own level. */
export interface AgentDefaults {
  model?: string
  /** The effort of each model that takes one, by the model's id. */
  efforts: Record<string, string>
}

/** What a session on the agent is on: what is picked, and for the part that is not, what `defaults` says. */
export function inForce(picked: InForce, defaults: AgentDefaults): InForce {
  const model = picked.model ?? defaults.model
  const effort = picked.effort ?? (model !== undefined ? defaults.efforts[model] : undefined)
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}
