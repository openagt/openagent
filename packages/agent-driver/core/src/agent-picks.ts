import { defineSetting, PICKED_AGENT, PICKED_PROFILE, PROFILES, profileOf, type AgentPick, type Profile, type Settings } from '@openagt/hooks'

/** What a launcher shows, and what a start uses where its options name no coding agent. */
export async function pickedAgent(settings: Settings, id?: string): Promise<AgentPick> {
  const profile = profileOf(await settings.get(PROFILES).catch((): Profile[] => []), id ?? await settings.get(PICKED_PROFILE))
  const { profile: pickedFor, ...pick } = await settings.get(PICKED_AGENT)
  const { driver, model, effort, context } = profile.options['agent-driver'] ?? {}
  if (driver === undefined || pickedFor === profile.id) return pick
  // The context cap is no agent's own: the profile's, else the one picked for every next run.
  const cap = context ?? pick.context
  return { driver, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}), ...(cap !== undefined ? { context: cap } : {}) }
}

/** Restore the agent's saved model and effort when selecting a different coding agent. */
export type AgentPickInput = AgentPick & { restore?: true }

type ModelPick = Pick<AgentPick, 'model' | 'effort'>

function modelPick({ model, effort }: AgentPick): ModelPick {
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/** Separate settings keep simultaneous changes to different agents from overwriting one another. */
function modelSetting(driver: string) {
  return defineSetting<ModelPick | undefined>({
    key: `agent-driver.modelFor.a${Buffer.from(driver).toString('hex')}`,
    scope: 'computer',
    perPerson: true,
    default: undefined,
    parse: value => {
      const parsed = PICKED_AGENT.parse(value)
      return parsed === undefined ? undefined : modelPick(parsed)
    },
  })
}

/**
 * The person's own model and effort for runs on the coding agent `driver`: the launcher's pick when
 * it is on that agent (its profile's, as {@link pickedAgent} reads it), else the one kept for that
 * agent when they last picked it. What a run started for them by no launcher, a scheduler's, is on.
 */
export async function pickedFor(settings: Settings, driver: string): Promise<{ model?: string; effort?: string }> {
  const picked = await pickedAgent(settings)
  if (picked.driver === driver) return modelPick(picked)
  return (await settings.get(modelSetting(driver))) ?? {}
}

/** Save a launcher pick against the profile the person was using. */
export async function saveAgentPick(settings: Settings, input: AgentPickInput): Promise<AgentPick> {
  const { profile: _profile, ...parsed } = PICKED_AGENT.parse(input) ?? {}
  const profile = profileOf(await settings.get(PROFILES), await settings.get(PICKED_PROFILE))
  let chosen = parsed
  if (parsed.driver !== undefined) {
    const key = modelSetting(parsed.driver)
    if (input.restore === true) {
      // The active pick from before per-agent settings is the only copy of that model.
      const previous = await settings.get(PICKED_AGENT)
      if (previous.driver !== undefined && (previous.model !== undefined || previous.effort !== undefined)) {
        const previousKey = modelSetting(previous.driver)
        if (await settings.get(previousKey) === undefined) await settings.set(previousKey, modelPick(previous))
      }
      // The context cap is no agent's own: it stays as picked.
      const context = parsed.context ?? previous.context
      chosen = { driver: parsed.driver, ...(await settings.get(key)), ...(context !== undefined ? { context } : {}) }
    } else {
      await settings.set(key, modelPick(parsed))
    }
  }
  await settings.set(PICKED_AGENT, { ...chosen, profile: profile.id })
  return chosen
}
