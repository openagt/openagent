import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Security } from './security.js'

// How this computer keeps agents away from the person's own accounts and files (the page
// `/secure`): whether Secure Mode is on, and the virtual machine agents run in. One small file of
// the computer's own beside the registry, as Team mode's: every part that asks (the accounts a run
// may work as, the connectors an agent gets, the scheduler's ticks, the address openagent.build
// opens) is in a process of its own, and many ask where nothing can be awaited. Read at each ask:
// a switch holds from the next one on, in every process.

export const SECURITY_FILE = 'openagent-security.json'

/** The file: `$XDG_CONFIG_HOME/openagent-security.json`, else `~/.openagent-security.json`, as the registry. */
export function securityPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, SECURITY_FILE)
  return join(env.HOME ?? '', '.' + SECURITY_FILE)
}

const VM_STATES: readonly unknown[] = ['on', 'off', 'deleted', 'inside']

/** The file as it is: no Secure Mode and no VM when there is none. */
export function readSecurity(env: NodeJS.ProcessEnv = process.env): Security {
  let text: string
  try {
    text = readFileSync(securityPath(env), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { secureMode: false }
    // There and not readable: never less careful than the person asked for.
    return { secureMode: true }
  }
  try {
    const { secureMode, vm, automationsPaused, seen } = JSON.parse(text) as Record<string, unknown>
    return {
      secureMode: secureMode === true,
      ...(VM_STATES.includes(vm) ? { vm: vm as NonNullable<Security['vm']> } : {}),
      ...(automationsPaused === true ? { automationsPaused: true as const } : {}),
      ...(seen === true ? { seen: true as const } : {}),
    }
  } catch {
    return { secureMode: true }
  }
}

/** Change what the file holds, the rest as it is: a key given `undefined` goes. */
export function changeSecurity(change: { [Key in keyof Security]?: Security[Key] | undefined }, env: NodeJS.ProcessEnv = process.env): Security {
  const path = securityPath(env)
  const next = { ...readSecurity(env), ...change } as Security
  mkdirSync(dirname(path), { recursive: true })
  const written = `${path}.${process.pid}.tmp`
  writeFileSync(written, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  chmodSync(written, 0o600)
  renameSync(written, path)
  return readSecurity(env)
}
