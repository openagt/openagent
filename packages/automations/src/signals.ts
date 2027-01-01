import { spawn, type ChildProcess } from 'node:child_process'
import { checkFailure } from './check.js'

/**
 * The commands automations give as their `signal`, each kept running by the scheduler while its automation is switched on: a line one prints
 * makes its automation's check due at once. An automation's check runs without it too, every `check-every`, so nothing depends on a signal.
 *
 * A signal's standard input is a pipe nothing is written to: its end says the scheduler is gone, killed ones included, and the
 * command must end then, or it would run for nobody.
 */

/** How long after one ended by itself it is started again. */
export const RESTART_MS = 60_000

/** An automation's signal, as it is to run. */
export interface Wanted {
  name: string
  shell: string
}

interface Running extends Wanted {
  child?: ChildProcess
  /** When it ended by itself. */
  endedAt?: number
}

export class Signals {
  private readonly running = new Map<string, Running>()

  /** `came` is called with the automation's name when its signal prints. */
  constructor(
    private readonly repo: string,
    private readonly came: (name: string) => void,
    private readonly log: (line: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Have the signals of `wanted` running, and no other: called again and again, as automations are switched on and off, and change. `env` gives the environment a check runs with: with none, nothing is started. */
  async keep(wanted: readonly Wanted[], env: () => Promise<Record<string, string> | undefined>): Promise<void> {
    for (const one of [...this.running.values()]) if (!wanted.some(({ name, shell }) => name === one.name && shell === one.shell)) this.end(one)
    const missing = wanted.filter(({ name }) => {
      const had = this.running.get(name)
      return had === undefined || (had.endedAt !== undefined && this.now() - had.endedAt >= RESTART_MS)
    })
    if (missing.length === 0) return
    const given = await env()
    if (given === undefined) return
    for (const one of missing) this.start(one, given)
  }

  stop(): void {
    for (const one of [...this.running.values()]) this.end(one)
  }

  private start({ name, shell }: Wanted, env: Record<string, string>): void {
    const child = spawn('sh', ['-c', shell], { cwd: this.repo, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const one: Running = { name, shell, child }
    this.running.set(name, one)
    let said = ''
    child.stdin.on('error', () => {})
    child.stdout.on('data', () => {
      if (this.running.get(name) === one) this.came(name)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      said = (said + String(chunk)).slice(-2_000)
      for (const line of String(chunk).split('\n')) if (line.trim() !== '') this.log(line)
    })
    const ended = (why: string): void => {
      if (this.running.get(name) !== one || one.endedAt !== undefined) return
      one.endedAt = this.now()
      delete one.child
      this.log(`[scheduler] the signal of ${name} ended, and is started again in a minute: ${why}`)
    }
    child.once('error', err => ended(err.message))
    child.once('close', code => ended(checkFailure(said) || `exit code ${code}`))
  }

  private end(one: Running): void {
    this.running.delete(one.name)
    one.child?.stdin?.end()
    one.child?.kill()
  }
}
