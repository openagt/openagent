import { spawn as nodeSpawn } from 'node:child_process'
import { join, relative } from 'node:path'
import { runningFolder } from './checkout.js'

/**
 * The launcher of an OpenAgent run from a git checkout (#2452): bare `openagent` there starts the
 * dashboard as a process of its own, from the build the checkout points at (`checkout.ts`), and
 * starts it again when it ends to be started again, after an update: into the new build, on the
 * same terminal, under the same service. It does nothing else, so its own code, the checkout's,
 * never needs to be new.
 *
 * Ctrl+C reaches the dashboard by itself (one process group), and the launcher waits for it to end;
 * a SIGTERM (a service's stop) is handed on to it.
 */

/** Set by the launcher in the dashboard's environment: the checkout it was started from. */
export const LAUNCHER_ENV = 'OPENAGENT_LAUNCHER'

/** The code the dashboard ends with to be started again (EX_TEMPFAIL). */
export const RESTART_CODE = 75

export interface LaunchOptions {
  /** The checkout the launcher runs from. */
  home: string
  /** The script started as `openagent`, in the checkout: the same one is started in the build. */
  script: string
  /** The words `openagent` was typed with, handed on. */
  argv: string[]
  spawn?: typeof nodeSpawn
  /** The folder to run from; {@link runningFolder} when unsaid. */
  folder?: (home: string) => Promise<string>
}

/** Run the dashboard until it ends for good: resolves with its exit code. */
export async function launch(opts: LaunchOptions): Promise<number> {
  const spawn = opts.spawn ?? nodeSpawn
  const folderOf = opts.folder ?? runningFolder
  const script = relative(opts.home, opts.script)
  let child: ReturnType<typeof nodeSpawn> | undefined
  const waitForIt = (): void => {}
  const handOn = (): void => void child?.kill('SIGTERM')
  process.on('SIGINT', waitForIt)
  process.on('SIGTERM', handOn)
  try {
    for (;;) {
      const folder = await folderOf(opts.home)
      const started = spawn(process.execPath, [join(folder, script), ...opts.argv], { stdio: 'inherit', env: { ...process.env, [LAUNCHER_ENV]: opts.home } })
      child = started
      const code = await new Promise<number>(resolve => {
        started.once('error', () => resolve(1))
        started.once('exit', (exit, signal) => resolve(exit ?? (signal === 'SIGINT' ? 130 : 1)))
      })
      if (code !== RESTART_CODE) return code
    }
  } finally {
    process.off('SIGINT', waitForIt)
    process.off('SIGTERM', handOn)
  }
}
