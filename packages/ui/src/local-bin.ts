import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

/**
 * The folders the installs a press runs put their programs in, with no admin: most agent providers' own
 * installers and gh's build go to `~/.local/bin`, OpenCode's installer to `~/.opencode/bin`. A shell
 * started from a terminal often has them on its PATH by the person's own setup; OpenAgent, started from
 * anywhere, puts them there itself, last, so what is installed after it started is found by its checks
 * and its sessions alike.
 */
const LOCAL_BINS = [join('.local', 'bin'), join('.opencode', 'bin')]

/** Put the folders of {@link LOCAL_BINS} on the PATH of `env`, those it lacks. */
export function withLocalBins(env: NodeJS.ProcessEnv): void {
  const folders = (env['PATH'] ?? '').split(delimiter).filter(Boolean)
  const missing = LOCAL_BINS.map(dir => join(env['HOME'] ?? homedir(), dir)).filter(dir => !folders.includes(dir))
  if (missing.length > 0) env['PATH'] = [...folders, ...missing].join(delimiter)
}
