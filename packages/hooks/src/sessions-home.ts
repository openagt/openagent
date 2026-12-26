import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'

/**
 * Where the sessions with no project work: `$XDG_CONFIG_HOME/openagent-sessions` when that is set,
 * beside the personal folder, else `~/.openagent-sessions`. The shell serves it as the sessions'
 * own place, and starts a run with no project there; the modules make each session's folder in it
 * (git-branches), keep its records (agent-driver) and sweep it. It sits beside
 * the personal folder, not in it: a session's folder holds its work, not its record.
 */
export function sessionsHome(env: NodeJS.ProcessEnv = process.env): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'openagent-sessions')
  return join(env.HOME || homedir(), '.openagent-sessions')
}

/** A path as the disk names it, the links in it followed; as given when it is not there. */
function onDisk(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

/** The sessions home when `cwd` is it or is in it, as {@link sessionsHome} names it; nothing for any other folder. Never throws. */
export async function sessionsHomeOf(cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const home = sessionsHome(env)
  const [at, of] = await Promise.all([onDisk(cwd), onDisk(home)])
  return at === of || at.startsWith(of + sep) ? home : undefined
}
