import { defineSetting } from '@openagt/plugins'
import { switchedOnByOf, type ScheduledCommandPicks, type ScheduledCommands, type SchedulePace } from './scheduled-commands.js'

/**
 * scheduled-agents' (#2394, decision 9): the scheduled commands this computer runs, by the
 * project's id, each with when it was switched on here and the pace set here. Kept per computer:
 * each computer switches its own on. The queue reads whether `work-queue` starts by itself, and how
 * often. A part that is not valid reads as unset, and the rest stays.
 */
export const SCHEDULED_COMMANDS = defineSetting<Record<string, ScheduledCommands>>({
  key: 'scheduled-agents.commands',
  scope: 'computer',
  default: {},
  parse: value => {
    if (!isMap(value)) return undefined
    const projects = Object.entries(value).flatMap(([project, commands]): [string, ScheduledCommands][] => {
      const kept = isMap(commands) ? Object.entries(commands).flatMap(([command, picks]) => picksFrom(command, picks)) : []
      return kept.length > 0 ? [[project, Object.fromEntries(kept)]] : []
    })
    return Object.fromEntries(projects)
  },
})

/** One command's picks, read strictly: a switch is a time, a pace one of its two readings; a command with neither is none. */
function picksFrom(command: string, value: unknown): [string, ScheduledCommandPicks][] {
  if (!isMap(value)) return []
  const on = typeof value['on'] === 'string' && !Number.isNaN(Date.parse(value['on'])) ? { on: value['on'] } : {}
  const by = on.on !== undefined ? switchedOnByOf(value['by']) : undefined
  const pace = paceFrom(value['pace'])
  return on.on !== undefined || pace !== undefined ? [[command, { ...on, ...(by ? { by } : {}), ...(pace ? { pace } : {}) }]] : []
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
