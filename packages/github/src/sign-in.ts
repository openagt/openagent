import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { sameLogin, type AccountSignIn, type SignedInPerson } from '@openagt/hooks'
import { accountDir, accountsRoot, asAccount, changeTeamPicks, loginInto, ownAlone, picksPath, whoAmI, writeFile600, type AccountFacts, type LoggingIn } from './accounts.js'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { accountsChanged } from './host-accounts.js'
import { forgetHosted } from './hosted.js'
import { jobFiles, jobState, stopJob, type JobFiles } from './job.js'

// Signing a person in on a machine shared by a team with the login that is their GitHub account
// here too (`account.access`' `signIn`): gh's own device login, as "Add a GitHub account" runs it,
// each into a folder of its own that no account is read from. The caller decides once GitHub said
// who it is: kept, the folder becomes that person's account; dropped, it goes, and its login with
// it. One nobody answers for is dropped when its code runs out, and what a process that ended left
// behind is dropped when the next one starts.

/** Where a sign-in's login waits: no login's name, so no account is read there. */
const FOLDER = '.signing-in-'

/** How long GitHub's code holds, as gh's login waits for it. */
const HOLDS_MS = 15 * 60_000

/** How long gh found, or not, holds. */
const HERE_MS = 60_000

/** How many may be under way at once: anyone who can open the page can start one, and each is a gh that waits. */
const MOST = 20

export interface SignInDeps {
  root?: () => string
  picks?: () => string
  gh?: GhRunner
  files?: (id: string) => JobFiles
  login?: (root: string, dir: string, files: JobFiles) => Promise<LoggingIn>
  /** Told once an account changed: what is read of the accounts, and of their repositories, is read again. */
  changed?: () => void
  holdsMs?: number
}

export function githubSignIn(deps: SignInDeps = {}): AccountSignIn {
  const root = deps.root ?? (() => accountsRoot())
  const picks = deps.picks ?? (() => picksPath())
  const gh = deps.gh ?? nodeGhRunner()
  const filesOf = deps.files ?? (id => jobFiles(`sign-in-${id}`))
  const login = deps.login ?? ((at, dir, files) => loginInto(at, dir, files))
  const changed =
    deps.changed ??
    (() => {
      accountsChanged()
      forgetHosted()
    })
  const holdsMs = deps.holdsMs ?? HOLDS_MS
  const underWay = new Map<string, { timer: ReturnType<typeof setTimeout>; facts?: AccountFacts }>()
  let swept = false

  const dirOf = (id: string): string => join(root(), `${FOLDER}${id}`)
  // Asked by every page that is not signed in: the program is looked for once a minute.
  let looked: { at: number; here: Promise<boolean> } | undefined
  const here = (): Promise<boolean> => {
    if (!looked || Date.now() - looked.at > HERE_MS) looked = { at: Date.now(), here: gh(['--version'], homedir()).then(() => true, () => false) }
    return looked.here
  }

  /** Nothing of the sign-in `id` stays: its gh, its folder with any login in it, its files. */
  const clear = (id: string): void => {
    clearTimeout(underWay.get(id)?.timer)
    underWay.delete(id)
    const files = filesOf(id)
    stopJob(files)
    rmSync(dirOf(id), { recursive: true, force: true })
    for (const path of [files.log, files.pid, files.exit]) rmSync(path, { force: true })
  }
  /** What a process that ended left behind. */
  const sweep = (): void => {
    if (swept) return
    swept = true
    let names: string[] = []
    try {
      names = readdirSync(root())
    } catch {
      // No accounts' folder yet.
    }
    for (const name of names) if (name.startsWith(FOLDER) && !underWay.has(name.slice(FOLDER.length))) clear(name.slice(FOLDER.length))
  }

  return {
    here,
    async start() {
      sweep()
      if (!(await here()) || underWay.size >= MOST) return undefined
      const id = randomBytes(12).toString('hex')
      const timer = setTimeout(() => clear(id), holdsMs)
      timer.unref?.()
      underWay.set(id, { timer })
      try {
        const { code, url } = await login(root(), dirOf(id), filesOf(id))
        return { id, userCode: code, verificationUri: url, expiresIn: Math.floor(holdsMs / 1000) }
      } catch (err) {
        clear(id)
        throw err
      }
    },
    async poll(id) {
      const one = underWay.get(id)
      if (!one) return { state: 'ended', reason: 'The code ran out. Start again.' }
      const state = jobState(filesOf(id))
      if (state?.running) return { state: 'pending' }
      if (!state || state.failed !== undefined || !existsSync(join(dirOf(id), 'hosts.yml'))) {
        clear(id)
        return { state: 'ended', reason: state && !state.running && state.failed !== undefined ? state.failed.replaceAll('\n', '; ') : 'GitHub gave no login.' }
      }
      const facts = (one.facts ??= await whoAmI(asAccount(gh, dirOf(id)), homedir()))
      const person: SignedInPerson = { ...facts, avatar: `https://avatars.githubusercontent.com/u/${facts.id}` }
      return { state: 'done', person }
    },
    async keep(id, teamOwner) {
      const facts = underWay.get(id)?.facts
      if (!facts) throw new Error('GitHub has not said whose login this is')
      const dir = accountDir(root(), facts.login)
      writeFile600(join(dirOf(id), 'account.json'), `${JSON.stringify(facts, null, 2)}\n`)
      rmSync(dir, { recursive: true, force: true })
      renameSync(dirOf(id), dir)
      // Theirs from here on: one someone else had added under this name, and shared, is shared no more.
      changeTeamPicks(team => {
        const was = team.owners[facts.login] ?? teamOwner
        return { ...team, owner: teamOwner, owners: { ...team.owners, [facts.login]: facts.login }, shared: sameLogin(was, facts.login) ? team.shared : team.shared.filter(one => one !== facts.login) }
      }, picks())
      ownAlone(facts.login, picks())
      clear(id)
      changed()
    },
    async drop(id) {
      clear(id)
    },
  }
}
