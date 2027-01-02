import { profileOf, type Profile, type ProfileOptions } from './profiles.js'
import { profileAgentOver } from './picks-over.js'

/**
 * What a session on the profile `id` starts with, among `saved`: the profile's options, and
 * Default's for what it leaves unset, field by field within a module's slice, and
 * within what each agent provider starts on ({@link profileAgentOver}).
 */
export function profileOptions(saved: readonly Profile[], id: string | undefined): ProfileOptions {
  const base = profileOf(saved, undefined).options
  const own = profileOf(saved, id).options
  if (own === base) return base
  const merged: Record<string, unknown> = { ...base, ...own }
  for (const [module, slice] of Object.entries(base)) {
    const over: unknown = (own as Record<string, unknown>)[module]
    if (isMap(slice) && isMap(over)) merged[module] = module === 'agent-driver' ? profileAgentOver(over, slice) : { ...slice, ...over }
  }
  return merged as ProfileOptions
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
