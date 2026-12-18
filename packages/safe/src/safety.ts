import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// How this computer keeps agents away from the person's own accounts and files (the page
// `/safe`): whether Safe Mode is on, and the virtual machine agents run in. One small file of the
// computer's own beside the registry, as Team mode's: the dashboard, `openagent vm` and the VM's
// service each read it, with no dashboard needed. Read at each ask: a switch holds from the next one
// on, in every process.

/** What the computer's safety file holds. */
export interface Safety {
  /** Safe Mode: what agents can reach here is looked at, and the red bar is up while they reach an account of the person's. */
  safeMode: boolean
  /**
   * The virtual machine agents run in: `on` and `off` are the computer's own word on the VM it
   * has, started at each login or kept stopped, and `deleted` on the one it had; `inside` is said in
   * the VM itself, of the OpenAgent that runs there. Absent: this computer never had one.
   */
  vm?: 'on' | 'off' | 'deleted' | 'inside'
  /** The page was opened once: the first steps hint at it no more. */
  seen?: true
  /** The GitHub login an SSH key of the person's was last found to be, said until SSH is asked again (`own-logins.ts`). */
  sshLogin?: string
}

/**
 * Whether a login on a git host is an agent's: it ends in `-agent`. What Safe Mode asks of
 * OpenAgent's accounts, so a person's own login is never taken for their agent's.
 */
export function isAgentLogin(login: string): boolean {
  return /.-agent$/i.test(login)
}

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
    const { safeMode, vm, seen, sshLogin } = JSON.parse(text) as Record<string, unknown>
    return {
      safeMode: safeMode === true,
      ...(VM_STATES.includes(vm) ? { vm: vm as NonNullable<Safety['vm']> } : {}),
      ...(seen === true ? { seen: true as const } : {}),
      ...(typeof sshLogin === 'string' && sshLogin !== '' ? { sshLogin } : {}),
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
