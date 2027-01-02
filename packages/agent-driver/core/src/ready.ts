import { execFile } from 'node:child_process'
import type { DriverFix, DriverReadiness } from './agent.js'

/**
 * Whether an agent provider's CLI can start a session at all, asked before a session spends a copy
 * on it: the CLI is installed, and it is signed in. Installed is not the same as usable: a CLI
 * that resolves fine and is signed out starts, and every session dies before its first turn.
 *
 * Only a CLI that says no out loud is a problem. An answer this module cannot read is "could not
 * say" and passes: a wrong "you are signed out" blocks a setup that works, which is worse than
 * the dead session this exists to prevent.
 */

/**
 * Run `<bin> <args>`: whether it succeeded, and everything it said. stdout and stderr merged,
 * since CLIs disagree about where a status line belongs.
 */
export type CliProbe = (bin: string, args: readonly string[]) => Promise<{ ok: boolean; output: string }>

/** How to ask one agent provider's CLI: what an adapter hands {@link checkCliReady}. */
export interface CliSpec {
  bin: string
  /** The fix when the CLI is missing, after "`<bin>` not found — ". */
  install: string
  /** The arguments that ask the CLI whether it is signed in. */
  authArgs: readonly string[]
  /** Reads the CLI's answer to its login question. `undefined` when it could not say. */
  signedIn: (result: { ok: boolean; output: string }) => boolean | undefined
  /** The command that logs the CLI in. */
  login: string
  /**
   * The commands a press may run for the person, each with no terminal and no admin: one that
   * installs the CLI where it is found again (a folder on the PATH sessions get), one that logs it in
   * in this computer's browser. A CLI with none is fixed by hand, as its line says.
   */
  fixes?: { install?: string; login?: string }
}

export interface DriverReadyOptions {
  /** The CLI binary to ask. Default the spec's own, on `PATH`. */
  bin?: string
  /** The probe. Default {@link probeCli}. */
  probe?: CliProbe
  /** Whether this process runs as root. Default reads its uid. */
  isRoot?: () => boolean
  /** The user `sudo` recorded, named in the root warning. Default `SUDO_USER`. */
  sudoUser?: string | undefined
  /**
   * Whether the person added an account beside the CLI's own login: one is a login sessions use, so the
   * CLI's own is not needed. Unsaid, only the CLI's own login counts.
   */
  addedAccount?: boolean
}

/**
 * Ask an agent provider's CLI whether a session can start. The login is asked only of a CLI that is
 * there: one "not found" beats two lines saying the same thing.
 *
 * Root is a warning, not a problem: under `sudo` the CLI looks for its credentials in root's home
 * and every session dies alike, saying nothing about why; but a container runs everything as root
 * legitimately.
 */
export async function checkCliReady(spec: CliSpec, opts: DriverReadyOptions = {}): Promise<DriverReadiness> {
  const bin = opts.bin ?? spec.bin
  const probe = opts.probe ?? probeCli
  const problems: string[] = []
  const warnings: string[] = []
  let fix: DriverFix | undefined
  let ownSignedOut = false

  const version = await probe(bin, ['--version'])
  if (!version.ok) {
    // One that is there and breaks says why: installed again, it may start. Node says where a program threw first, and the error lines later.
    const lines = version.output.trim().split('\n')
    const said = lines.find(line => /^\w*Error( \[\w+\])?: /.test(line)) ?? lines[0]
    const problem = said ? `\`${bin}\` is installed but does not start: ${said}` : `\`${bin}\` not found — ${spec.install}`
    problems.push(problem)
    if (spec.fixes?.install !== undefined) fix = { kind: 'install', command: spec.fixes.install, problem }
  } else if (spec.signedIn(await probe(bin, spec.authArgs)) === false) {
    if (opts.addedAccount) ownSignedOut = true
    else {
      const problem = `\`${bin}\` is not signed in. Run \`${spec.login}\`, then start again.`
      problems.push(problem)
      if (spec.fixes?.login !== undefined) fix = { kind: 'sign-in', command: spec.fixes.login, problem }
    }
  }

  if ((opts.isRoot ?? runningAsRoot)()) {
    const sudoUser = opts.sudoUser !== undefined ? opts.sudoUser : process.env['SUDO_USER']
    warnings.push(
      `OpenAgent runs as root, so the agent provider looks for your login in root's home folder and will not find it. Run OpenAgent as ${sudoUser ? `\`${sudoUser}\`` : 'your own user'}, without \`sudo\`.`,
    )
  }
  return { problems, warnings, ...(fix ? { fix } : {}), ...(ownSignedOut ? { ownSignedOut: true as const } : {}) }
}

/** The real probe: the binary on `PATH`, ten seconds at most. One still busy then (a slow disk, a computer at its limit) is there, and could not say. */
export function probeCli(bin: string, args: readonly string[]): Promise<{ ok: boolean; output: string }> {
  return probeWithin(10_000, bin, args)
}

export function probeWithin(timeout: number, bin: string, args: readonly string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise(resolve => {
    execFile(bin, [...args], { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err || err.killed === true, output: `${String(stdout)}${String(stderr)}` })
    })
  })
}

/** Windows has no uid, and is never root by this test. */
function runningAsRoot(): boolean {
  return process.getuid?.() === 0
}
