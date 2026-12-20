import { execFile } from 'node:child_process'

// `gh` as a report is posted with it: given the time an upload of pictures and a video takes, and
// keeping what it printed when it fails, since `gh issue create` still prints the issue it made
// when only some of its attachments went up.

/** `gh` run with `args` in the folder `cwd`, `env` added to its environment: what it printed. */
export type Gh = (args: string[], cwd: string, env?: Record<string, string>) => Promise<string>

/** How long `gh` may take to upload a report's files and make the issue. */
const POST_TIMEOUT_MS = 5 * 60_000

/** `gh` failed: its own line, and what it had printed. */
export class GhFailed extends Error {
  constructor(
    message: string,
    readonly stdout: string,
  ) {
    super(message)
  }
}

/** `gh` on PATH, with the time a post takes; a failure is a {@link GhFailed}. */
export const postingGh: Gh = (args, cwd, env) =>
  new Promise<string>((resolve, reject) => {
    execFile('gh', args, { cwd, timeout: POST_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) }, (err, stdout, stderr) => {
      if (err) reject(new GhFailed(String(stderr).trim() || err.message, String(stdout)))
      else resolve(String(stdout))
    })
  })

const attaching = new WeakSet<Gh>()

/**
 * Whether this computer's `gh` attaches files to an issue (`gh issue create --attach`): an older
 * one does not know the flag. Asked of `gh` itself, and no more once it said yes; a `gh` that
 * cannot be asked is not called too old: what is wrong with it is said when it is used.
 */
export async function attaches(gh: Gh, cwd: string): Promise<boolean> {
  if (attaching.has(gh)) return true
  const help = await gh(['issue', 'create', '--help'], cwd).catch(() => undefined)
  if (help !== undefined && !/--attach\b/.test(help)) return false
  if (help !== undefined) attaching.add(gh)
  return true
}

/** The issue `gh issue create` printed the address of, if it did. */
export function issueIn(said: string): { url: string; number: number } | undefined {
  const found = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/(\d+)/.exec(said)
  return found ? { url: found[0], number: Number(found[1]) } : undefined
}
