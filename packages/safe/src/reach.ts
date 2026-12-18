import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { sameLogin } from '@openagt/hooks'

/** GitHub's host, the one Safe Mode looks at. */
export const HOST = 'github.com'

/** The repositories an agent's account was given beyond the public ones everyone reads. */
export interface Reach {
  /** The private ones it reads, its own among them, by `owner/name`. */
  private: string[]
  /** The public ones of others it may write to. */
  writes: string[]
}

/** Run `gh` with `env` added to this process's own: what it printed, or why it failed. */
export type GhRunner = (args: string[], env: Record<string, string>) => Promise<string>

export const nodeGh: GhRunner = (args, env) =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { cwd: homedir(), timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr).trim() || err.message)) : resolve(String(stdout))))
  })

/**
 * What `gh`, working as `login` with `env` (what the modules give a run of it, `account.access`),
 * says the account reaches: every repository it owns, works on, or has through an organization.
 */
export async function readReach(env: Record<string, string>, login: string, gh: GhRunner = nodeGh): Promise<Reach> {
  const said = await gh(['api', '--hostname', HOST, '--paginate', 'user/repos?affiliation=owner,collaborator,organization_member&per_page=100', '--jq', '.[] | [.full_name, (.private | tostring), ((.permissions.push // false) | tostring)] | @tsv'], env)
  const rows = said.split('\n').flatMap(line => {
    const [name = '', hidden, push] = line.trim().split('\t')
    return name.includes('/') ? [{ name, hidden: hidden === 'true', push: push === 'true' }] : []
  })
  const names = (found: typeof rows) => found.map(row => row.name).sort((a, b) => a.localeCompare(b))
  return { private: names(rows.filter(row => row.hidden)), writes: names(rows.filter(row => !row.hidden && row.push && !sameLogin(row.name.split('/')[0]!, login))) }
}
