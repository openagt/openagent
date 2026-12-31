import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { addressOfRemote } from '@openagt/git'
import { errorMessage } from '../error-message.js'
import type { OpenAgentPackage } from '../version.js'
import { hashOf, stateFolder } from './checkout.js'
import { unusedOf } from './in-use.js'
import { READY_MARK, changeUrl, execLogged, type Exec, type UpdateChange, type UpdateSource } from './source.js'

/**
 * OpenAgent installed from npm (`npx @openagt/install`, `npm i -g`): it follows npm's releases of its
 * package. An update never installs over the install that runs: each release goes to a folder of its
 * own in this user's state folder, installed there by npm, and the install runs the release its
 * pointer names from then on, as a checkout runs its build (`launcher.ts`). Run again by hand to a
 * newer version than that release, the install runs itself.
 */

/** npm's document of a package: its versions, the newest, and when each came out. */
export interface Packument {
  'dist-tags'?: { latest?: string }
  /** Each version's manifest: where npm serves its file, among the rest. */
  versions?: Record<string, { dist?: { tarball?: string } }>
  time?: Record<string, string>
}

/** The title of the commit `version` of the GitHub repository at `repo` (`https://github.com/o/r`) was released from: its `v<version>` tag's. */
export type ReleaseTitle = (repo: string, version: string) => Promise<{ title: string; hash: string } | undefined>

export interface ReleaseSourceOptions {
  /** The package's folder the install put, the one OpenAgent's launcher was started from. */
  home: string
  /** The package that runs: `home`'s, or the release it points at. */
  running: OpenAgentPackage
  /** How npm runs. */
  exec?: Exec
  /** The package's document on npm; rejects when npm does not answer. */
  packument?: (name: string) => Promise<Packument>
  /** Whether npm serves the file at `url`, a version's tarball: false only once npm said it has none. */
  served?: (url: string) => Promise<boolean>
  title?: ReleaseTitle
  env?: NodeJS.ProcessEnv
}

/** A version as a caller names it: a release's, never an option npm would take. */
const VERSION = /^\d+\.\d+\.\d+$/

/** How long npm and GitHub are given to answer. */
const ASK_MS = 10_000

/**
 * Compare two `major.minor.patch` versions numerically (a prerelease or build suffix after `-` or
 * `+` is stripped, missing parts read as 0): -1, 0 or 1.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] => (v.split(/[-+]/)[0] ?? '').split('.').map(n => parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na !== nb) return na < nb ? -1 : 1
  }
  return 0
}

/** Where the releases of the install at `home` go, one folder per version, beside the file naming the one it runs. */
export function releasesOf(home: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(stateFolder(env), 'releases', hashOf(resolve(home)))
}

/** The folder of package `name` in a release's folder. */
export function releasePackage(folder: string, name: string): string {
  return join(folder, 'node_modules', ...name.split('/'))
}

/** The version whose release the install at `home` runs, when an update installed one. */
export async function pointedRelease(home: string, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const said = (await readFile(join(releasesOf(home, env), 'current'), 'utf8').catch(() => '')).trim()
  return VERSION.test(said) ? said : undefined
}

/** The name and version of the package in `dir`; none where it cannot be read. */
function packageIn(dir: string): { name: string; version: string; repository?: unknown } | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown; repository?: unknown }
    return typeof pkg.name === 'string' && typeof pkg.version === 'string' ? { name: pkg.name, version: pkg.version, repository: pkg.repository } : undefined
  } catch {
    return undefined
  }
}

/**
 * The package folder the install at `home` runs OpenAgent from: the release its pointer names, once
 * it is whole and newer than the install's own version; the install itself otherwise.
 */
export async function runningRelease(home: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const own = packageIn(home)
  const version = await pointedRelease(home, env)
  if (own === undefined || version === undefined) return home
  const folder = join(releasesOf(home, env), version)
  if (!existsSync(join(folder, READY_MARK))) return home
  return compareVersions(version, own.version) > 0 ? releasePackage(folder, own.name) : home
}

/** npm's registry, asked for the whole document: the versions, and when each came out. */
async function registryPackument(name: string): Promise<Packument> {
  const res = await fetch(`https://registry.npmjs.org/${name}`, { signal: AbortSignal.timeout(ASK_MS) }).catch(() => {
    throw new Error('npm did not answer. Is this computer online?')
  })
  if (!res.ok) throw new Error(`npm answered ${res.status}`)
  return (await res.json()) as Packument
}

/** npm's registry, asked for a version's file without downloading it: only its 404 says it serves none. */
async function registryServes(url: string): Promise<boolean> {
  const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(ASK_MS) }).catch(() => undefined)
  return res?.status !== 404
}

/** GitHub's API, asked for the commit a release's tag names. */
const githubTitle: ReleaseTitle = async (repo, version) => {
  const path = repo.replace(/^https:\/\/github\.com\//, '')
  const res = await fetch(`https://api.github.com/repos/${path}/commits/v${version}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(ASK_MS) })
  if (!res.ok) return undefined
  const body = (await res.json()) as { sha?: unknown; commit?: { message?: unknown } }
  const message = typeof body.commit?.message === 'string' ? body.commit.message : ''
  return typeof body.sha === 'string' && message ? { hash: body.sha, title: message.split('\n')[0] ?? '' } : undefined
}

/** The repository a package's manifest names, as GitHub addresses its pages; none when it is elsewhere. */
function repoOf(repository: unknown): string | undefined {
  const url = typeof repository === 'string' ? repository : typeof repository === 'object' && repository !== null ? (repository as { url?: unknown }).url : undefined
  const address = typeof url === 'string' ? addressOfRemote(url.replace(/^git\+/, '')) : undefined
  return address?.startsWith('github.com/') ? `https://${address}` : undefined
}

/** The updates of an install from npm: its package's releases, each installed beside the install by npm. */
export function releaseSource(opts: ReleaseSourceOptions): UpdateSource {
  const exec = opts.exec ?? execLogged
  const ask = opts.packument ?? registryPackument
  const serves = opts.served ?? registryServes
  const titleOf = opts.title ?? githubTitle
  const name = opts.running.name
  const releases = releasesOf(opts.home, opts.env)
  const repo = repoOf(packageIn(opts.running.dir)?.repository)
  /** npm's list of the package's releases, the newest first. */
  const versions = `https://www.npmjs.com/package/${name}?activeTab=versions`
  /** The last document read: the lists read it rather than ask npm again. */
  let read: Packument | undefined
  /** The titles read, by version: a release never changes. */
  const titles = new Map<string, Promise<UpdateChange>>()
  const packument = async (): Promise<Packument> => (read ??= await ask(name))
  /** The versions released (no prerelease), oldest first. */
  const released = (doc: Packument): string[] =>
    Object.keys(doc.versions ?? {})
      .filter(version => VERSION.test(version))
      .sort(compareVersions)
  const said = (doc: Packument, versions: string[]): Promise<UpdateChange[]> =>
    Promise.all(
      versions.map(version => {
        const at = doc.time?.[version]
        const bare: UpdateChange = { id: version, ...(at !== undefined ? { at } : {}) }
        if (repo === undefined) return Promise.resolve(bare)
        let titled = titles.get(version)
        if (!titled) {
          titled = titleOf(repo, version).then(
            found => (found ? { ...bare, title: found.title, url: changeUrl(repo, found.hash, found.title) } : bare),
            () => bare,
          )
          titles.set(version, titled)
        }
        return titled
      }),
    )
  return {
    from: 'npm',
    running: async () => opts.running.version,
    async newest() {
      const doc = await ask(name).catch((err: unknown) => {
        throw new Error(`Could not look at npm’s releases: ${errorMessage(err)}`)
      })
      read = doc
      const latest = doc['dist-tags']?.latest
      const past = (version: string | undefined): version is string => version !== undefined && compareVersions(version, opts.running.version) > 0
      if (!past(latest)) return { to: opts.running.version, behind: 0 }
      // npm lists a release minutes before it serves its file (#2991): until it does, the release before it is the newest.
      const file = doc.versions?.[latest]?.dist?.tarball
      const to = file === undefined || (await serves(file)) ? latest : released(doc).filter(version => compareVersions(version, latest) < 0).at(-1)
      if (!past(to)) return { to: opts.running.version, behind: 0 }
      const behind = released(doc).filter(version => past(version) && compareVersions(version, to) <= 0).length
      return { to, behind: Math.max(behind, 1) }
    },
    folder: async to => join(releases, to),
    async prepare(to, folder, logFile) {
      await rm(folder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true })
      await writeFile(logFile, '')
      try {
        await exec('npm', ['install', '--prefix', folder, '--no-fund', '--no-audit', `${name}@${to}`], folder, logFile)
      } catch (err) {
        await rm(folder, { recursive: true, force: true })
        throw new Error(`The install of ${to} failed: ${errorMessage(err)}`)
      }
    },
    async pointAt(to) {
      const file = join(releases, 'current')
      await mkdir(releases, { recursive: true })
      await writeFile(`${file}.new`, `${to}\n`)
      await rename(`${file}.new`, file)
    },
    async drop(keep) {
      const versions = new Set((await readdir(releases).catch(() => [])).map(entry => entry.replace(/\.log$/, '')))
      const old = [...versions].filter(version => !keep.includes(version) && VERSION.test(version))
      for (const folder of await unusedOf(old.map(version => join(releases, version)))) {
        await rm(`${folder}.log`, { force: true })
        await rm(folder, { recursive: true, force: true })
      }
    },
    async changes(from, to, max) {
      if (!VERSION.test(from) || !VERSION.test(to)) return []
      const doc = await packument().catch(() => undefined)
      if (!doc) return []
      const between = released(doc).filter(version => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
      return said(doc, between.reverse().slice(0, max))
    },
    async recent(to, max) {
      if (!VERSION.test(to)) return []
      const doc = await packument().catch(() => undefined)
      if (!doc) return []
      return said(doc, released(doc).filter(version => compareVersions(version, to) <= 0).reverse().slice(0, max))
    },
    all: async () => versions,
    page: async () => versions,
  }
}
