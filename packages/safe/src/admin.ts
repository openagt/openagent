import { spawn } from 'node:child_process'
import { succeeds } from '@openagt/install'

// A script as the administrator, for the dashboard, which has no terminal for `sudo` to ask in:
// the password the person typed in the dashboard goes to `sudo` on its standard input, never
// among its arguments, which every program here can read, and is kept nowhere.

/** The password was not taken: the person types it again. */
export class WrongPassword extends Error {
  constructor() {
    super('That password was not taken. It is the one you log in to this computer with.')
  }
}

/** What the script says first: it started, so the password was taken. */
const STARTED = 'openagent: started as the administrator'

/** Whether `sudo` runs here with no password asked. */
export function asksNoPassword(): Promise<boolean> {
  return succeeds('sudo', ['-n', 'true'])
}

/**
 * Run `script` as the administrator with the person's `password`, or with none where `sudo` asks
 * none ({@link asksNoPassword}: no password is set, or one given before still stands); throws
 * {@link WrongPassword}, or what the script's last line said when it failed.
 */
export function withPassword(script: string, password: string | undefined, sudo: string = 'sudo'): Promise<void> {
  return new Promise((resolve, reject) => {
    const run = ['/bin/sh', '-c', `echo '${STARTED}'\n${script}`]
    // `-k`: a password given before does not stand in for this one.
    const child = spawn(sudo, password === undefined ? ['-n', ...run] : ['-S', '-k', '-p', '', ...run], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })
    let out = ''
    let said = ''
    child.stdout.on('data', chunk => (out += String(chunk)))
    child.stderr.on('data', chunk => (said += String(chunk)))
    child.stdin.on('error', () => {})
    // Once, and its input closed: asked again, sudo finds nothing more and ends.
    child.stdin.end(password === undefined ? '' : `${password}\n`)
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) return resolve()
      if (!out.includes(STARTED)) return reject(/not (?:in the sudoers|allowed)|may not run/i.test(said) ? new Error('Your user may not act as the administrator of this computer (`sudo`): ask whoever may to run `openagent vm on`.') : new WrongPassword())
      reject(new Error(said.trim().split('\n').at(-1) || 'A step as the administrator failed.'))
    })
  })
}
