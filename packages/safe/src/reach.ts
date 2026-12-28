import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { sameLogin } from '@openagt/hooks'

/** GitHub's host, the one Safe looks at. */
export const HOST = 'github.com'

/** A repository an agent's account was given beyond what everyone has: a private one, or a public one of others it may write to. */
export interface ReachedRepo {
  /** `owner/name`. */
  name: string
  private: boolean
  /** The account may write to it, not only read it. */
  writes: boolean
  /** The account's own. */
  own: boolean
}

/** Run `gh` with `env` added to this process's own: what it printed, or why it failed. */
export type GhRunner = (args: string[], env: Record<string, string>) => Promise<string>

export const nodeGh: GhRunner = (args, env) =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { cwd: homedir(), timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr).trim() || err.message)) : resolve(String(stdout))))
  })

/**
 * What `gh`, working as `login` with `env` (what the modules give a run of it, `GitBranchesPlugin`),
 * says the account reaches, of every repository it owns, works on, or has through an organization:
 * the private ones first, each kind by name.
 */
export async function readReach(env: Record<string, string>, login: string, gh: GhRunner = nodeGh): Promise<ReachedRepo[]> {
  const said = await gh(['api', '--hostname', HOST, '--paginate', 'user/repos?affiliation=owner,collaborator,organization_member&per_page=100', '--jq', '.[] | [.full_name, (.private | tostring), ((.permissions.push // false) | tostring)] | @tsv'], env)
  return said
    .split('\n')
    .flatMap((line): ReachedRepo[] => {
      const [name = '', hidden, push] = line.trim().split('\t')
      return name.includes('/') ? [{ name, private: hidden === 'true', writes: push === 'true', own: sameLogin(name.split('/')[0]!, login) }] : []
    })
    .filter(repo => repo.private || (repo.writes && !repo.own))
    .sort((a, b) => Number(b.private) - Number(a.private) || a.name.localeCompare(b.name))
}
