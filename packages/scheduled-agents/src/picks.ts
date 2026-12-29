import { projectId } from '@openagt/projects'
import { createPlugins, loadHandedDown, type Plugins, type Settings } from '@openagt/plugins'
import { SCHEDULED_COMMANDS } from './commands-setting.js'
import type { ScheduledCommands, SwitchedOnBy } from './scheduled-commands.js'
import { automationRoom } from './automation-room.js'
import type { PacePick } from './pace.js'
import type { AutomationLimitArgs, AutomationRoom } from './plugin.js'

/**
 * This computer's switches (when, and who switched each on) and paces of a project's scheduled commands (#2394, decision 9): kept in
 * OpenAgent's settings (`scheduled-agents.commands`, per computer, by the project's id), where the
 * queue reads them too, and not in the state file. Read and saved through the store of the
 * distribution handed down to this process: a scheduler OpenAgent started has it, and so have the
 * dashboard's commands and a run's agent. A command run by hand outside OpenAgent has none: it reads
 * every command off, and saves no switch or pace.
 */

/** The switches and paces of one project, as the state holds them. */
export interface Picks {
  switches?: Record<string, string>
  switchedBy?: Record<string, SwitchedOnBy>
  paces?: Record<string, PacePick>
}

/** Where the settings come from: the distribution handed down to this process, read once; a test gives its own. */
export const picksSettings: { of: () => Promise<Settings | undefined> } = { of: handedDown }

let loaded: Promise<Plugins | undefined> | undefined
/** The distribution handed down to this process, loaded once; none outside OpenAgent. */
function handedPlugins(): Promise<Plugins | undefined> {
  loaded ??= loadHandedDown()
  return loaded
}

/** The plugins this process works with: none outside OpenAgent. */
export async function pluginsHere(): Promise<Plugins> {
  return (await handedPlugins()) ?? createPlugins([])
}

function handedDown(): Promise<Settings | undefined> {
  return handedPlugins().then(plugins => plugins?.settings)
}

/**
 * Where the plugins on that limit automations (`automationLimit`) let a run go: asked through
 * the distribution handed down to this process. Outside OpenAgent there is none, and nothing holds it.
 */
export async function roomFor(args: Omit<AutomationLimitArgs, 'settings'>): Promise<AutomationRoom> {
  const plugins = await handedPlugins()
  return plugins !== undefined ? automationRoom(plugins, args) : {}
}

/** Why a switch or a pace cannot be saved here. */
export const NO_SETTINGS = "this machine's switches and paces are OpenAgent's settings, which a command reaches only where OpenAgent started it: from its dashboard, or an agent it started"

/**
 * The switches and paces this computer keeps for the project at `repo`: none outside OpenAgent.
 * Read from `settings` where given (the dashboard's own, to its server part), else from the
 * distribution handed down to this process.
 */
export async function readPicks(repo: string, given?: Settings): Promise<Picks> {
  const settings = given ?? (await picksSettings.of())
  if (!settings) return {}
  return picksOf((await settings.get(SCHEDULED_COMMANDS))[projectId(repo)] ?? {})
}

/** Save the switches and paces of the project at `repo`, in place of the ones kept: none take its entry away. */
export async function savePicks(repo: string, picks: Picks): Promise<void> {
  const commands = commandsOf(picks)
  const settings = await picksSettings.of()
  if (!settings) {
    if (Object.keys(commands).length === 0) return
    throw new Error(NO_SETTINGS)
  }
  const id = projectId(repo)
  const { [id]: _kept, ...others } = await settings.get(SCHEDULED_COMMANDS)
  await settings.set(SCHEDULED_COMMANDS, Object.keys(commands).length > 0 ? { ...others, [id]: commands } : others)
}

/** Whether two states keep the same switches and paces. */
export function samePicks(a: Picks, b: Picks): boolean {
  return canonical(commandsOf(a)) === canonical(commandsOf(b))
}

function picksOf(commands: ScheduledCommands): Picks {
  const switches = Object.entries(commands).flatMap(([command, picks]) => (picks.on !== undefined ? [[command, picks.on] as const] : []))
  const switchedBy = Object.entries(commands).flatMap(([command, picks]) => (picks.on !== undefined && picks.by !== undefined ? [[command, picks.by] as const] : []))
  const paces = Object.entries(commands).flatMap(([command, picks]) => (picks.pace !== undefined ? [[command, picks.pace as PacePick] as const] : []))
  return { ...(switches.length > 0 ? { switches: Object.fromEntries(switches) } : {}), ...(switchedBy.length > 0 ? { switchedBy: Object.fromEntries(switchedBy) } : {}), ...(paces.length > 0 ? { paces: Object.fromEntries(paces) } : {}) }
}

function commandsOf({ switches = {}, switchedBy = {}, paces = {} }: Picks): ScheduledCommands {
  const names = [...new Set([...Object.keys(switches), ...Object.keys(paces)])].sort()
  return Object.fromEntries(names.map(name => [name, { ...(switches[name] !== undefined ? { on: switches[name] } : {}), ...(switches[name] !== undefined && switchedBy[name] !== undefined ? { by: switchedBy[name] } : {}), ...(paces[name] !== undefined ? { pace: paces[name] } : {}) }]))
}

/** One JSON spelling for equal values, whatever the order their keys were set in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}
