import { sameLogin } from '@openagt/hooks'
import { HOST } from './accounts.js'
import type { GhRunner } from './gh.js'

/** The repositories an agent's account was given beyond the public ones everyone reads. */
export interface Reach {
  /** The private ones it reads, its own among them, by `owner/name`. */
  private: string[]
  /** The public ones of others it may write to. */
  writes: string[]
}

/** What `gh`, working as `login`, says the account reaches: every repository it owns, works on, or has through an organization. */
export async function readReach(gh: GhRunner, cwd: string, login: string): Promise<Reach> {
  const said = await gh(['api', '--hostname', HOST, '--paginate', 'user/repos?affiliation=owner,collaborator,organization_member&per_page=100', '--jq', '.[] | [.full_name, (.private | tostring), ((.permissions.push // false) | tostring)] | @tsv'], cwd)
  const rows = said.split('\n').flatMap(line => {
    const [name = '', hidden, push] = line.trim().split('\t')
    return name.includes('/') ? [{ name, hidden: hidden === 'true', push: push === 'true' }] : []
  })
  const names = (found: typeof rows) => found.map(row => row.name).sort((a, b) => a.localeCompare(b))
  return { private: names(rows.filter(row => row.hidden)), writes: names(rows.filter(row => !row.hidden && row.push && !sameLogin(row.name.split('/')[0]!, login))) }
}
