import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Safety } from './safety.js'

// How this computer keeps agents away from the person's own accounts and files (the page
// `/safe`): whether Safe Mode is on, and the virtual machine agents run in. One small file of
// the computer's own beside the registry, as Team mode's: every part that asks (the accounts a run
// may work as, the connectors an agent gets, the scheduler's ticks, the address openagent.build
// opens) is in a process of its own, and many ask where nothing can be awaited. Read at each ask:
// a switch holds from the next one on, in every process.

export const SAFETY_FILE = 'openagent-safety.json'

/** The file: `$XDG_CONFIG_HOME/openagent-safety.json`, else `~/.openagent-safety.json`, as the registry. */
export function safetyPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, SAFETY_FILE)
  return join(env.HOME ?? '', '.' + SAFETY_FILE)
}

const VM_STATES: readonly unknown[] = ['on', 'off', 'deleted', 'inside']

/** The file as it is: no Safe Mode and no VM when there is none. */
export function readSafety(env: NodeJS.ProcessEnv = process.env): Safety {
  let text: string
  try {
    text = readFileSync(safetyPath(env), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { safeMode: false }
    // There and not readable: never less careful than the person asked for.
    return { safeMode: true }
  }
  try {
    const { safeMode, vm, automationsPaused, seen } = JSON.parse(text) as Record<string, unknown>
    return {
      safeMode: safeMode === true,
      ...(VM_STATES.includes(vm) ? { vm: vm as NonNullable<Safety['vm']> } : {}),
      ...(automationsPaused === true ? { automationsPaused: true as const } : {}),
      ...(seen === true ? { seen: true as const } : {}),
    }
  } catch {
    return { safeMode: true }
  }
}

/** Change what the file holds, the rest as it is: a key given `undefined` goes. */
export function changeSafety(change: { [Key in keyof Safety]?: Safety[Key] | undefined }, env: NodeJS.ProcessEnv = process.env): Safety {
  const path = safetyPath(env)
  const next = { ...readSafety(env), ...change } as Safety
  mkdirSync(dirname(path), { recursive: true })
  const written = `${path}.${process.pid}.tmp`
  writeFileSync(written, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  chmodSync(written, 0o600)
  renameSync(written, path)
  return readSafety(env)
}
