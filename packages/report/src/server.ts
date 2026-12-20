import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Reporter } from '@openagt/hooks/reported-by'
import { act, read, type RpcComputerHost } from '@openagt/hooks/rpc'
import { postsAs, type PostsAs } from './account.js'
import { bodyOf, TEXT_MAX, TITLE_MAX } from './body.js'
import { attaches, GhFailed, issueIn, postingGh, type Gh } from './gh.js'
import { GH_TOO_OLD, noWriteAccess, REPOSITORY, type CannotAttach } from './repository.js'
import { PART_MAX } from './limits.js'
import { begun, folderOf, isReportId, keepPart, removed, staged, stagedRoot } from './staging.js'
import { openagentVersion } from './version.js'

// report's server part (`@openagt/hooks/rpc`), in no project: OpenAgent posts a report itself, as
// an issue on its own repository (Suleiman's decision on #2768), with `gh issue create --attach`,
// which uploads the pictures and the video. The page sends each file a part at a time (`stage`),
// then `post` starts `gh` and answers at once: an upload takes longer than a call may, so the page
// asks how it ended (`outcome`). What a caller sends is checked here, whatever its type says: it
// comes from a page.

/** What the panel says before Post: the account the report goes out as, and what this computer can do. */
export interface Account {
  /** The GitHub account a report is posted as; none when OpenAgent has none the person may use. */
  login?: string
  /** Who the report's text says reported it: set when the account is not the person's own. */
  reporter?: Reporter
  /** Why no picture or video can go with a report, when none can: it is then a text alone. */
  cannotAttach?: CannotAttach
  /** OpenAgent's version, as the report says it. */
  version: string
}

/** How a post goes, or went. */
export type Outcome =
  | { state: 'posting' }
  /** The issue is made; `missing` says, in `gh`'s words, what of its attachments did not go up. */
  | { state: 'posted'; url: string; number: number; as: string; missing?: string }
  /** No issue was made; `cannot`: because its files could not be attached, and why. */
  | { state: 'failed'; error: string; cannot?: CannotAttach }
  /** Nothing is known of that report here: its post never came, or OpenAgent started again since. */
  | { state: 'unknown' }

/** What a report says beside its files. */
export interface Report {
  /** The report's id, from {@link ReportServer.begin}. */
  post: string
  title: string
  text: string
  /** The page's path, the browser in a few words and the window's size, as the panel showed them. */
  page: string
  browser: string
  window: string
  /** What each picture staged shows, in a word, in the order they were sent: its alt text. */
  alts?: string[]
}

/** What the server part works with: tests give their own. */
export interface ReportDeps {
  /** `gh` on this computer: as nobody when asked what it can do, else as one of OpenAgent's accounts, by the environment the host gives for it. */
  gh: Gh
  /** Where reports are staged. */
  root: string
  version: () => string
  now: () => number
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')

/** A report that was not posted, and why. */
type Refused = Outcome & { state: 'failed' }

/** What a second Post of a report is told while the first one runs. */
export const POSTING_ALREADY = 'That report is being posted already.'

/** How long what GitHub said of an account's access is kept: it is asked as that account, a process each time. */
const ACCESS_KEPT_MS = 10 * 60_000

export function reportServer(deps: ReportDeps) {
  /** The posts this process started, by their report: asked twice, a report is posted once. */
  const posts = new Map<string, Outcome>()
  /** Whether each account can write to the repository, as GitHub last said. */
  const access = new Map<string, { at: number; writes: boolean }>()

  /** Whether the account can write to the repository, asked of GitHub as that account; undefined when it cannot be asked. */
  async function writes({ login, env }: PostsAs): Promise<boolean | undefined> {
    const kept = access.get(login)
    if (kept && deps.now() - kept.at < ACCESS_KEPT_MS) return kept.writes
    const said = await deps.gh(['api', `repos/${REPOSITORY}`, '--jq', '.permissions.push'], homedir(), env).then(out => out.trim(), () => undefined)
    if (said !== 'true' && said !== 'false') return undefined
    access.set(login, { at: deps.now(), writes: said === 'true' })
    return said === 'true'
  }

  /** Why a report posted as the account `as` can carry no file, if it cannot. What cannot be found out is not a reason: `gh` says it when it is run. */
  async function cannotAttach(as: PostsAs | undefined): Promise<CannotAttach | undefined> {
    if (!(await attaches(deps.gh, homedir()))) return 'gh-too-old'
    return as !== undefined && (await writes(as)) === false ? 'no-write-access' : undefined
  }
  const refusal = (cannot: CannotAttach, login: string): Refused => ({ state: 'failed', error: cannot === 'gh-too-old' ? GH_TOO_OLD : noWriteAccess(login), cannot })

  /** What a report is posted with, the account and its files; or why it is not posted, checked before `gh` is run. */
  async function readied(host: RpcComputerHost, input: Report): Promise<Refused | { as: PostsAs; files: string[] }> {
    if (typeof input.title !== 'string' || input.title.trim() === '') return { state: 'failed', error: 'A report needs a title.' }
    if (input.title.trim().length > TITLE_MAX) return { state: 'failed', error: `A title is at most ${TITLE_MAX} characters.` }
    const as = await postsAs(host)
    if (!as) return { state: 'failed', error: 'OpenAgent has no GitHub account to post as: add one in Settings › Accounts.' }
    const files = await staged(deps.root, input.post)
    const cannot = files.length > 0 ? await cannotAttach(as) : undefined
    return cannot ? refusal(cannot, as.login) : { as, files }
  }

  async function posting(id: string, report: Report, as: PostsAs, files: string[]): Promise<Outcome> {
    const folder = folderOf(deps.root, id)
    try {
      await writeFile(join(folder, 'body.md'), bodyOf({ text: text(report.text, TEXT_MAX), seen: { page: text(report.page, 200), browser: text(report.browser, 80), window: text(report.window, 20), version: deps.version() }, reporter: as.reporter }))
      // A picture's alt text follows its path after `#`; a video has none.
      const attach = files.flatMap((file, index) => ['--attach', `./${file}${file.startsWith('picture-') ? `#${text(report.alts?.[index], 60).replace(/[#\r\n]+/g, ' ').trim() || 'Picture'}` : ''}`])
      let said: string
      let missing: string | undefined
      try {
        said = await deps.gh(['issue', 'create', '--repo', REPOSITORY, '--title', report.title.trim(), '--body-file', 'body.md', ...attach], folder, as.env)
      } catch (err) {
        // The issue is made with what went up: `gh` then fails, and still prints the issue's address.
        if (!(err instanceof GhFailed) || !issueIn(err.stdout)) throw err
        said = err.stdout
        missing = err.message
      }
      const issue = issueIn(said)
      if (!issue) throw new Error(`gh did not say which issue it made: ${said.trim() || 'it printed nothing'}`)
      return { state: 'posted', ...issue, as: as.login, ...(missing !== undefined ? { missing } : {}) }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      // What `gh` says of itself when it is run after all: the same two reasons, in the same words.
      if (/unknown flag: --attach/.test(error)) return refusal('gh-too-old', as.login)
      if (/attaching files requires write access/.test(error)) return refusal('no-write-access', as.login)
      return { state: 'failed', error }
    } finally {
      await removed(deps.root, id)
    }
  }

  return {
    /** The account a report goes out as, and whether a picture or a video can go with it. */
    account: read(async (host: RpcComputerHost, _input: object): Promise<Account> => {
      const as = await postsAs(host)
      const cannot = await cannotAttach(as)
      return { ...(as ? { login: as.login, ...(as.reporter ? { reporter: as.reporter } : {}) } : {}), ...(cannot ? { cannotAttach: cannot } : {}), version: deps.version() }
    }),

    /** Begin a report: its id, which its files are staged under and it is posted by. */
    begin: act(async (_host: RpcComputerHost, _input: object): Promise<{ post: string }> => ({ post: await begun(deps.root, deps.now()) })),

    /** Keep one part of a picture or a video of a report, in base64: the first of a file of `type`, or the next of `file`. Answers the file. */
    stage: act(
      async (_host: RpcComputerHost, input: { post: string; type?: string; file?: string; data: string }): Promise<{ file: string }> => {
        if (!isReportId(input.post)) throw new Error('That is no report.')
        if (typeof input.data !== 'string') throw new Error('A part of a file is sent in base64.')
        return { file: await keepPart(deps.root, input.post, { type: input.type, file: input.file, data: Buffer.from(input.data, 'base64') }) }
      },
      { maxInput: Math.ceil(PART_MAX / 3) * 4 + 1024 },
    ),

    /**
     * Post a report as an issue, with the files staged for it: started here, and answered at once
     * as `posting` ({@link ReportServer.outcome} says how it ended). Refused, with nothing posted,
     * for a report with no title, with no account to post as, and with files where none can be
     * attached. A report is posted once: a second Post of it while the first runs is refused, and
     * one after it ended is answered how it ended.
     */
    post: act(
      async (host: RpcComputerHost, input: Report): Promise<Outcome> => {
        if (!isReportId(input.post)) throw new Error('That is no report.')
        const known = posts.get(input.post)
        if (known?.state === 'posting') throw new Error(POSTING_ALREADY)
        if (known) return known
        // Said before anything is waited for: a second Post that comes meanwhile finds this one under way.
        posts.set(input.post, { state: 'posting' })
        const ready = await readied(host, input).catch((err: unknown): Refused => ({ state: 'failed', error: err instanceof Error ? err.message : String(err) }))
        if ('state' in ready) {
          await removed(deps.root, input.post)
          posts.set(input.post, ready)
          return ready
        }
        void posting(input.post, input, ready.as, ready.files).then(
          outcome => posts.set(input.post, outcome),
          // Never left under way: a second Post would be refused for good.
          (err: unknown) => posts.set(input.post, { state: 'failed', error: err instanceof Error ? err.message : String(err) }),
        )
        return { state: 'posting' }
      },
      // The text may be long; the files are not in it.
      { maxInput: 2 * TEXT_MAX },
    ),

    /** How the post of a report goes, or went. */
    outcome: read(async (_host: RpcComputerHost, input: { post: string }): Promise<Outcome> => posts.get(input.post) ?? { state: 'unknown' }),
  }
}

export type ReportServer = ReturnType<typeof reportServer>

const server = reportServer({
  gh: postingGh,
  root: stagedRoot(),
  version: openagentVersion,
  now: Date.now,
})

export const { account, begin, stage, post, outcome } = server
