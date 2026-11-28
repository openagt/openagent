import { originUrl, remoteHostOf, type GitRunner } from '@openagt/hooks'

/** An account of OpenAgent's at a git host, as git talks with a remote as it. */
export interface RemoteAccount {
  login: string
  /** The host the account is at: a remote elsewhere is refused. */
  host: string
  /** The git settings that make git use the account, as `[key, value]`, in order: no secret itself. */
  config: [string, string][]
}

/** The git commands that talk with a remote: what goes as the account. */
const REMOTE_COMMANDS = new Set(['fetch', 'push', 'pull', 'ls-remote'])

/**
 * `git`, with every talk with `origin` going as `account`, never as the person's own login: the
 * person's credential helpers are dropped first, theirs and any the environment set, so the
 * account's are the only ones asked. A remote at another host is refused, and one that is a folder
 * on this disk asks no login, and goes as it is. Every other command is `git`'s own.
 */
export function accountGit(git: GitRunner, account: RemoteAccount): GitRunner {
  return async (args, cwd) => {
    if (!REMOTE_COMMANDS.has(args[0] ?? '') || !args.includes('origin')) return git(args, cwd)
    const url = await originUrl(cwd, git)
    const host = url === undefined ? undefined : remoteHostOf(url)
    if (host === undefined) return git(args, cwd)
    if (account.host.toLowerCase() !== host) throw new Error(`OpenAgent sends nothing to ${host} as your own login, and @${account.login} is at ${account.host}`)
    return git(['-c', 'credential.helper=', ...account.config.flatMap(([key, value]) => ['-c', `${key}=${value}`]), ...args], cwd)
  }
}
