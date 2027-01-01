/**
 * The one name a project has on every computer: where its repository was cloned from, as
 * `host/path` (`github.com/me/shop`). A project's id is made from its folder's path, which is
 * another path on another computer, so a session sent to a computer names its project by this.
 *
 * The same repository reads the same whichever way it was cloned: the scheme, a user before the
 * host, a port, a trailing `.git` or slash are dropped, and letters are lowered, since the git
 * hosts match names without regard to case. Not an address at all (a path on this disk, a
 * `file:` address) is none.
 *
 * What it does not see through: a host that serves the two ways under two names or two paths
 * (`ssh.github.com`, Azure DevOps). Such a project reads as two, and the other computer says it
 * does not have it.
 *
 * Pure: no node imports, so browser-side code can read an address too. The address of the
 * repository in a folder is asked of git, in `origin.ts`.
 */
export function addressOfRemote(remote: string): string | undefined {
  return spellingOfRemote(remote)?.toLowerCase()
}

/**
 * A remote's `host/path` in the letters it was written with: what another computer is given to
 * clone the repository from, since not every host matches names without regard to case. Undefined
 * wherever {@link addressOfRemote} is.
 */
export function spellingOfRemote(remote: string): string | undefined {
  const url = remote.trim().replace(/[?#].*$/, '')
  // `git@host:path`, the scp-like form: no scheme, a colon before the path.
  const scp = /^(?:[^/\s]*@)?([^:/\s@]+):(?!\/\/)(.+)$/.exec(url)
  const web = scp ? null : /^([a-z][a-z0-9+.-]*):\/\/(?:[^/\s]*@)?([^:/\s@]+)(?::\d+)?\/(.+)$/i.exec(url)
  if (web?.[1]!.toLowerCase() === 'file') return undefined
  const [host, rest] = scp ? [scp[1]!, scp[2]!] : web ? [web[2]!, web[3]!] : []
  // One letter before a colon is a drive (`C:\repo`), a folder on this disk.
  if (host === undefined || rest === undefined || host.length < 2) return undefined
  const path = rest.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '')
  return path ? `${host}/${path}` : undefined
}

/** The host a remote's address is on; none for a folder on this disk. */
export function remoteHostOf(remote: string): string | undefined {
  return spellingOfRemote(remote)?.split('/')[0]?.toLowerCase()
}

/**
 * What a person typed as a repository's address, read: `github.com/you/shop`, the same with
 * `https://` before it, `ssh://git@github.com/you/shop.git`, or `git@github.com:you/shop.git`.
 * The address of a page of it reads as the repository: `github.com/you/shop/issues/3`. So does the
 * command that clones it, as its host's Code button and its README give it: `git clone <address>`,
 * `gh repo clone you/shop`.
 * Undefined for anything else: a folder on this disk, another kind of address, a name that could
 * be read as an option or lead out of the folder projects are cloned into. Pure, so the page can
 * tell an address from a search word as it is typed, before OpenAgent is asked anything.
 */
export interface TypedRepository {
  /** What git is given. */
  url: string
  /** The repository's one name on every computer: see {@link addressOfRemote}. */
  address: string
  /** The repository's own name, the last part of its path, in the letters typed. */
  name: string
}

const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i
/** A part of a path: `.github` and `.dotfiles` are names too; `.`, `..` and `.git` are none. */
const SEGMENT = /^(?!\.{1,2}$|\.git$)[a-z0-9_.][a-z0-9._~-]*$/i
const MAX_TYPED = 512
/** The hosts where a repository is always `owner/name`: what follows is a page in it. */
const TWO_PART_HOSTS = new Set(['github.com', 'bitbucket.org', 'codeberg.org'])

/**
 * The repository's path in a web address pasted from a page of it (#2681): an issue, a pull
 * request, a file. Its query and fragment go; a `-` segment starts a GitLab page on any host, and
 * no repository's path can hold one; where a repository is always `owner/name`, the rest is a page.
 * Elsewhere the path is kept whole: a host with groups (`gitlab.example.com/team/sub/app`) could
 * be read wrong.
 */
function pageless(host: string, path: string): string {
  const segments = path.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/')
  const page = segments.indexOf('-')
  const kept = page === -1 ? segments : segments.slice(0, page)
  return (TWO_PART_HOSTS.has(host.toLowerCase()) ? kept.slice(0, 2) : kept).join('/')
}

/** A command that clones one repository, with nothing else asked of it: its tool when that is `gh`, and what it clones. */
const CLONES = /^(?:\$\s+)?(?:git|(gh)\s+repo)\s+clone\s+(["']?)(\S+?)\2$/

/** The address in a command that clones it; what was typed when it is no such command. */
function outOfCommand(typed: string): string {
  const [, gh, , given] = CLONES.exec(typed) ?? []
  if (given === undefined) return typed
  // `gh` takes a repository of GitHub by its name alone.
  return gh !== undefined && /^[^/:]+\/[^/:]+$/.test(given) ? `github.com/${given}` : given
}

export function typedRepository(typed: string): TypedRepository | undefined {
  // GitHub sends `www.github.com` on to `github.com`, the one name the rest of OpenAgent knows it by.
  const said = outOfCommand(typed.trim()).replace(/\/+$/, '').replace(/^(https:\/\/)?www\.(?=github\.com\/)/i, '$1')
  if (!said || said.length > MAX_TYPED || /[\s\x00-\x1f\x7f]/.test(said)) return undefined
  const scp = /^([a-z0-9_][a-z0-9._-]*)@([^:/@]+):([^:].*)$/i.exec(said)
  const web = scp ? null : /^(?:(https|ssh):\/\/(?:([a-z0-9_][a-z0-9._-]*)@)?)?([^:/@]+)(?::(\d{1,5}))?\/(.+)$/i.exec(said)
  const [host, rest] = scp ? [scp[2]!, scp[3]!] : web ? [web[3]!, web[1]?.toLowerCase() === 'ssh' ? web[5]! : pageless(web[3]!, web[5]!)] : []
  if (host === undefined || rest === undefined || !HOST.test(host) || !host.includes('.')) return undefined
  const segments = rest.split('/')
  if (!segments.every(segment => SEGMENT.test(segment))) return undefined
  const name = segments.at(-1)!.replace(/\.git$/i, '')
  if (!name || !SEGMENT.test(name)) return undefined
  const scheme = web?.[1]?.toLowerCase()
  // A user or a port is for SSH; a web address has neither, so no login rides in what was typed.
  if (web && scheme !== 'ssh' && (web[2] !== undefined || web[4] !== undefined)) return undefined
  // Written anew from its parts, so git is given the two kinds of address it is allowed, as it spells them.
  const url = scp ? said : scheme === 'ssh' ? `ssh://${web![2] !== undefined ? `${web![2]}@` : ''}${host}${web![4] !== undefined ? `:${web![4]}` : ''}/${rest}` : `https://${host}/${rest}`
  const address = addressOfRemote(url)
  return address ? { url, address, name } : undefined
}
