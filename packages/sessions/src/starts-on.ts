import type { DriverModel, PersonalSetup, RunAgent } from '@openagt/agent-driver'
import { readPersonal } from './engine/config.js'
import { inForce, type AgentDefaults, type InForce } from './in-force.js'
import { agentModels } from './models.js'
import type { SessionAccounts } from './plugin.js'

// What a coding agent runs where nothing is picked, asked of the agent, and what a start is on by it.

/** The model of `models` named `id`, by its id or the full id it runs today. */
function listed(models: readonly DriverModel[], id: string): DriverModel | undefined {
  return models.find(model => model.id === id) ?? models.find(model => model.resolvedId === id)
}

/** What `agent` runs where nothing is picked, in the project in `cwd` or in none; its models as the account a session takes first offers them, among those `given` gives sessions beside its own login. */
export async function agentDefaults(agent: RunAgent, { given, ...opts }: { cwd?: string; personal: PersonalSetup; given?: SessionAccounts | undefined }): Promise<AgentDefaults> {
  const [models, saved] = await Promise.all([agentModels(agent, given ? { given } : {}).catch((): DriverModel[] => []), agent.saved?.(opts).catch(() => undefined)])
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

/** How long a start waits on what the agent runs where nothing is picked: its list of models is kept, so only a start before the first answer waits. */
const DEFAULTS_MS = 8_000

/**
 * What a run on `agent` started in `dir` is on: `picked`, and for the part it leaves out, what the
 * agent runs where nothing is picked ({@link agentDefaults}). An agent that cannot say within
 * `waitMs` runs on whatever it takes by itself: `picked` as it is.
 */
export async function startsOn(agent: RunAgent, picked: InForce, dir: string, given?: SessionAccounts, waitMs = DEFAULTS_MS): Promise<InForce> {
  if (picked.model !== undefined && picked.effort !== undefined) return picked
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), waitMs)
    timer.unref()
  })
  const defaults = await Promise.race([readPersonal(dir, () => {}).then(personal => agentDefaults(agent, { cwd: dir, personal, given })), late]).catch(() => undefined)
  clearTimeout(timer)
  return defaults ? inForce(picked, defaults) : picked
}
