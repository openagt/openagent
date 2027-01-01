import { execFile, spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { AdminStep, InstallIO } from './platform.js'

/** `value` as one word of a shell script, whatever it holds. */
export function quoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/** Run a command to its end; rejects with what it said when it fails. */
export function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, (error, _stdout, stderr) => (error ? rejectPromise(new Error(String(stderr).trim() || error.message)) : resolvePromise()))
  })
}

/**
 * Runs `step` as the administrator, in this terminal, which asks for the password. sudo ends with
 * the same code for a refused password as for a step that failed, and has said which above.
 */
export function asAdmin(step: AdminStep, io: InstallIO): Promise<void> {
  io.out(`◆ ${step.says}`)
  return new Promise((resolvePromise, rejectPromise) => {
    spawn('sudo', ['/bin/sh', '-c', step.script], { stdio: 'inherit' })
      .on('error', (err: NodeJS.ErrnoException) => rejectPromise(err.code === 'ENOENT' ? new Error('`sudo` not found. Install it, then run this again.') : err))
      .on('exit', code =>
        code === 0 ? resolvePromise() : rejectPromise(new Error('sudo refused the password, or a step it ran failed: see above. Run this again to retry.')),
      )
  })
}

/** Whether `command` runs to its end without failing. */
export function succeeds(command: string, args: string[]): Promise<boolean> {
  return run(command, args).then(
    () => true,
    () => false,
  )
}

/**
 * Whether `command` is on this computer: in `PATH`, or in a folder of the administrator's
 * commands, which a person's own `PATH` may leave out (`/usr/sbin`).
 */
export async function installed(command: string, path: string | undefined): Promise<boolean> {
  const folders = [...(path ?? '').split(delimiter).filter(Boolean), '/usr/local/sbin', '/usr/sbin', '/sbin']
  for (const folder of folders) {
    if (await access(join(folder, command), constants.X_OK).then(() => true, () => false)) return true
  }
  return false
}
