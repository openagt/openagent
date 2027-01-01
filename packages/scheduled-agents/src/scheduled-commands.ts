// What a computer keeps of a project's scheduled commands. Node-free: the pages show it.

/**
 * How often at most a scheduled command starts on a computer, where a person set it there:
 * whenever its check finds work, or a wait from its last start (`6h`, `2d`), counted from a time
 * of day when it has one (`at`, `HH:MM`), since the pick was made (`since`, ISO).
 */
export type SchedulePace = { work: true } | { every: string; at?: string; since: string }

/**
 * Who switched a scheduled command on: a person (on a computer shared by a team, a teammate, by
 * their GitHub username; on a computer of one person, none named: that person), an agent's run, or
 * a plugin whose switch brought its rows on with it.
 */
export interface SwitchedOnBy {
  /** The teammate, by their GitHub username; with `agent`, whose run it was. */
  login?: string
  /** Their name, as GitHub has it. */
  name?: string
  /** The run whose agent switched it on, by its id. */
  agent?: string
  /** The plugin switched on with it, by its module's name. */
  plugin?: string
}

/** What a computer keeps of one scheduled command, where a person set it there: when they switched it on and who did, and its pace. */
export interface ScheduledCommandPicks {
  /** When it was switched on on this computer, ISO: it is off without. */
  on?: string
  /** Who switched it on; none for a switch from before it was kept. */
  by?: SwitchedOnBy
  pace?: SchedulePace
}

/** A project's scheduled commands as a computer keeps them, by the command as a person types it without its slash (`work-queue`). */
export type ScheduledCommands = Record<string, ScheduledCommandPicks>

/** Where a person changes {@link SCHEDULED_COMMANDS}: scheduled-agents' page, by its segment and its name. */
export const SCHEDULED_COMMANDS_PAGE = { segment: 'automations', label: 'Automations' } as const

/** Who switched a command on, as far as `value` says it: its parts that are words, the rest left out; none for no map. */
export function switchedOnByOf(value: unknown): SwitchedOnBy | undefined {
  if (!isMap(value)) return undefined
  const word = (key: keyof SwitchedOnBy) => (typeof value[key] === 'string' && value[key] !== '' && (value[key] as string).length <= 200 ? { [key]: value[key] as string } : {})
  return { ...word('login'), ...word('name'), ...word('agent'), ...word('plugin') }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
