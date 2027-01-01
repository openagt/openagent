import { defineSetting } from '@openagt/plugins'
import { switchedOnByOf, type AutomationPicks, type AutomationsPicks, type SchedulePace } from './automation-picks.js'

/**
 * scheduled-agents' (#2394, decision 9): the automations this computer runs, by the
 * project's id, each with when it was switched on here and the pace set here. Kept per computer:
 * each computer switches its own on. The queue reads whether `work-queue` starts by itself, and how
 * often. A part that is not valid reads as unset, and the rest stays.
 */
export const AUTOMATIONS = defineSetting<Record<string, AutomationsPicks>>({
  key: 'scheduled-agents.automations',
  scope: 'computer',
  default: {},
  parse: value => {
    if (!isMap(value)) return undefined
    const projects = Object.entries(value).flatMap(([project, automations]): [string, AutomationsPicks][] => {
      const kept = isMap(automations) ? Object.entries(automations).flatMap(([automation, picks]) => picksFrom(automation, picks)) : []
      return kept.length > 0 ? [[project, Object.fromEntries(kept)]] : []
    })
    return Object.fromEntries(projects)
  },
})

/** One automation's picks, read strictly: a switch is a time, a pace one of its two readings; an automation with neither is none. */
function picksFrom(automation: string, value: unknown): [string, AutomationPicks][] {
  if (!isMap(value)) return []
  const on = typeof value['on'] === 'string' && !Number.isNaN(Date.parse(value['on'])) ? { on: value['on'] } : {}
  const by = on.on !== undefined ? switchedOnByOf(value['by']) : undefined
  const pace = paceFrom(value['pace'])
  return on.on !== undefined || pace !== undefined ? [[automation, { ...on, ...(by ? { by } : {}), ...(pace ? { pace } : {}) }]] : []
}

function paceFrom(value: unknown): SchedulePace | undefined {
  if (!isMap(value)) return undefined
  if (value['work'] === true) return { work: true }
  const { every, at, since } = value
  if (typeof every !== 'string' || typeof since !== 'string' || (at !== undefined && typeof at !== 'string')) return undefined
  return { every, ...(typeof at === 'string' ? { at } : {}), since }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
