import { spawn as nodeSpawn } from 'node:child_process'
import { join, relative } from 'node:path'

/**
 * OpenAgent's launcher (#2452): bare `openagent` starts the dashboard as a process of its own, from
 * the update what it was installed as points at (`install.ts`): a git checkout's build, or an
 * install from npm's release. It starts it again when it ends to be started again, after an update:
 * into the new one, on the same terminal, under the same service. It does nothing else, so its own
 * code, the install's, never needs to be new.
 *
 * Ctrl+C reaches the dashboard by itself (one process group), and the launcher waits for it to end;
 * a SIGTERM (a service's stop) is handed on to it.
 */

/** Set by the launcher in the dashboard's environment: what it was started from (`home`). */
export const LAUNCHER_ENV = 'OPENAGENT_LAUNCHER'

/**
 * Set by the launcher in the dashboard's environment: it runs the build of a branch the owner
 * picked whatever the checkout holds (#2855). A launcher is the install's own code, never updated
 * by an update: one older than this runs a branch's build only where it holds the checkout's commit.
 */
export const LAUNCHER_BRANCHES_ENV = 'OPENAGENT_LAUNCHER_BRANCHES'

/** Set by the launcher in the environment of a dashboard it starts again: an update started it, nobody typed `openagent` just now. */
export const RESTARTED_ENV = 'OPENAGENT_RESTARTED'

/** The code the dashboard ends with to be started again (EX_TEMPFAIL). */
export const RESTART_CODE = 75

export interface LaunchOptions {
  /** What OpenAgent was installed as, which the launcher runs from: the checkout, or the installed package. */
  home: string
  /** The script started as `openagent`, in `home`: the same one is started in the folder it runs from. */
  script: string
  /** The words `openagent` was typed with, handed on. */
  argv: string[]
  spawn?: typeof nodeSpawn
  /** The folder to run from: `home`'s own, or the update it points at. */
  folder: (home: string) => Promise<string>
}

/** Run the dashboard until it ends for good: resolves with its exit code. */
export async function launch(opts: LaunchOptions): Promise<number> {
  const spawn = opts.spawn ?? nodeSpawn
  const script = relative(opts.home, opts.script)
  let child: ReturnType<typeof nodeSpawn> | undefined
  const waitForIt = (): void => {}
  const handOn = (): void => void child?.kill('SIGTERM')
  process.on('SIGINT', waitForIt)
  process.on('SIGTERM', handOn)
  try {
    for (let again = false; ; again = true) {
      const folder = await opts.folder(opts.home)
      const started = spawn(process.execPath, [join(folder, script), ...opts.argv], { stdio: 'inherit', env: { ...process.env, [LAUNCHER_ENV]: opts.home, [LAUNCHER_BRANCHES_ENV]: '1', ...(again ? { [RESTARTED_ENV]: '1' } : {}) } })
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
