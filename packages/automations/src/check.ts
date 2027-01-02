import { spawn } from 'node:child_process'
import { FOUND_MAX, LAST_RUN_ENV, NEVER_STARTED_SINCE_MS, SWITCHED_ON_ENV, TRY_TIMEOUT_MS } from './names.js'
import { promptOf, type Automation, type Takes } from './schedule.js'

/**
 * An automation's check (#1774): the shell line its skill gives as `when`, run through the shell at
 * the repository root, told when the automation last started (`$LAST_RUN`) and when it was switched
 * on here (`$SWITCHED_ON`). What it prints says whether the automation is due and, for an automation with
 * `each`, which runs to continue or start. A session the check started is handed what it printed,
 * after its automation and apart from it; a person trying a line is shown it the same way.
 */

/** The most a check may print, in characters. */
const OUTPUT_MAX = 4 * 1024 * 1024

/** What a check said. */
export interface CheckResult {
  ok: boolean
  stdout: string
  stderr: string
}

/**
 * Run a check at the repository root through the shell, within its budget; the check reads
 * `lastRun` as `$LAST_RUN`, and `switchedOn` as `$SWITCHED_ON` when given. `account` is the
 * environment of the account sessions work as at the git host, so a check that asks `gh` asks as it.
 */
export function runCheck(repo: string, shell: string, timeoutMs: number, lastRun: string, switchedOn?: string, account: Record<string, string> = {}): Promise<CheckResult> {
  return new Promise<CheckResult>(resolve => {
    // Its own process group, so its time limit ends all the line started (`curl … | jq`), not its shell alone: each tick would leave its own behind.
    // Nobody types to a check: one that reads its input finds it at its end at once, where it would wait out its whole budget.
    const child = spawn('sh', ['-c', shell], { cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...account, [LAST_RUN_ENV]: lastRun, ...(switchedOn !== undefined ? { [SWITCHED_ON_ENV]: switchedOn } : {}) } })
    let [stdout, stderr, cut] = ['', '', '']
    const end = (why: string): void => {
      cut ||= why
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        // Already gone.
      }
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const timer = setTimeout(() => end(`it took longer than ${timeoutMs / 1000} seconds`), timeoutMs)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk).length > OUTPUT_MAX && end('it printed too much'))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk).length > OUTPUT_MAX && end('it printed too much'))
    child.once('error', err => (clearTimeout(timer), resolve({ ok: false, stdout, stderr: err.message })))
    child.once('close', code => {
      clearTimeout(timer)
      // A check ended for running out of its time says so: what it had printed to then says nothing of why it failed.
      const ok = code === 0 && cut === ''
      resolve({ ok, stdout, stderr: cut || (ok || stderr.trim() ? stderr : `it ended with exit code ${code}`) })
    })
  })
}

/** A line that only says where more is written (npm's log file), which says nothing of why. */
const POINTER = /complete log of this session|for the full report|^\/\S+\.log$|^npm (error|ERR!)\s*$/i
/** A line that says why something failed. */
const REASON = /not found|not in this registry|no such|denied|refused|cannot|can't|could not|unable|missing|invalid|failed|error/i

/**
 * Why a check failed, in one line, as the page says it: the line of what it wrote that says why,
 * not the last one, which for npm names its log file. A package npm does not have is said so, and
 * so is a missing `jq`, which the skills' checks read JSON with: what failed after it failed for want of it.
 */
export function checkFailure(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map(line => line.replace(/^npm (error|ERR!)\s*/i, '').trim())
    .filter(line => line !== '' && !POINTER.test(line))
  // `sh: 1: jq: not found` (dash), `sh: line 1: jq: command not found` (bash).
  if (lines.some(line => /\bjq: (command )?not found$/.test(line))) return 'it needs jq, which is not installed on this computer'
  const missing = lines.map(line => /'?(@?[\w./-]+?)(@[\w.^~-]+)?'? is not in this registry/.exec(line)).find(found => found !== null)
  if (missing) return `the package ${missing[1]} is not on npm`
  return [...lines].reverse().find(line => REASON.test(line) && !/^code\s/i.test(line)) ?? lines.at(-1) ?? ''
}

/**
 * The time a check is given as `$LAST_RUN`: an ISO time in UTC to the whole second
 * (`2026-10-09T10:00:00Z`), the shape `gh --search`, a GitHub `since` and `jq`'s `fromdate` all
 * read. The fraction of a second is dropped, never rounded up: a thing that came in that same
 * second is found twice rather than never.
 */
export function lastRunValue(iso: string): string {
  return new Date(Math.floor(Date.parse(iso) / 1000) * 1000).toISOString().replace('.000Z', 'Z')
}

/** Since when a check asks where nothing says since when, ISO: {@link NEVER_STARTED_SINCE_MS} before `now`. */
export function neverStartedSince(now: Date): string {
  return new Date(now.getTime() - NEVER_STARTED_SINCE_MS).toISOString()
}

/**
 * Whether a check's output says the automation is due (#1774): the output parsed as JSON is
 * something other than empty — `[]`, `{}`, `null`, `false`, `""`, `0` and no output at all are not
 * due. Every skill command prints JSON on stdout, so a check like `queue` needs no piping.
 * Output that is not JSON counts by its text: anything non-blank is due.
 */
export function isDue(stdout: string): boolean {
  const text = stdout.trim()
  if (!text) return false
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return true
  }
  if (value === null || value === false || value === '' || value === 0) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value as object).length > 0
  return true
}

/**
 * What a session of an automation with `takes` is started for, of the JSON list of texts its check printed:
 * its first, or all of them, blank ones left out. None for output that is no such list. Without
 * NUL characters: each travels as a command-line argument.
 */
export function takenTasks(stdout: string, takes: Takes): string[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return undefined
  const tasks = (value as string[]).map(task => task.replaceAll('\0', '').trim())
  const taken = (takes === 'first' ? tasks.slice(0, 1) : tasks).filter(task => task !== '')
  return taken.length > 0 ? taken : undefined
}

/** An item an automation with `each` printed: a session to continue, with its words. */
export interface ResumeItem {
  session: string
  text: string
  /** Whose words on the git host the session goes on with, by their username, when they are one person's: its log says so. */
  by?: string
  /** A person's own words to the agent are among its words: a direct instruction, which no limit on automations holds back. */
  direct?: true
}

/** An item an automation with `each` printed: what a new session is for, its words, the branch it works on and the git host account it works as, when named. */
export interface StartItem {
  for: string
  text: string
  branch?: string
  /** The account at the git host the session works as, by its login: the person's who called for it, on a computer shared by a team. */
  gitAccount?: string
  /** Whose words on the git host called for the session, by their username: the session is theirs, and its log says the scheduler started it for them. */
  by?: string
  /** `by` is one of OpenAgent's accounts, no person: nobody asked for the session, which is `person`'s, else this computer's own person's, and its record says the account started it. */
  agent?: true
  person?: string
  /** `by` is none of this OpenAgent's people: the session is theirs as its guest, on this computer's accounts and picks. */
  guest?: true
  /** A direct instruction, as {@link ResumeItem.direct}. */
  direct?: true
}

/**
 * What an automation with `each` printed: each session it names with its words, a session named twice once with
 * its words joined, and each new session it asks for, what it is for and as which account named twice
 * once, the same way, for whoever it names first: a thread may get a session of each account called there.
 * One named twice is a direct instruction when one of the times is.
 * Nothing for output that says no work ({@link isDue}); a reason for output that is no such list.
 */
export function eachItems(stdout: string): { resumes: ResumeItem[]; starts: StartItem[] } | string {
  if (!isDue(stdout)) return { resumes: [], starts: [] }
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return 'the check printed no JSON'
  }
  if (!Array.isArray(value)) return 'the check printed no list'
  const sessions = new Map<string, { texts: string[]; by: (string | undefined)[]; direct: boolean }>()
  const starts = new Map<string, { for: string; texts: string[]; branch?: string; gitAccount?: string; direct: boolean; callers: (Pick<StartItem, 'by' | 'agent' | 'person' | 'guest'> | undefined)[] }>()
  for (const item of value) {
    const said = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {}
    const field = (key: string): string | undefined => (typeof said[key] === 'string' && said[key].trim() ? said[key].trim() : undefined)
    const [text, session, what, branch, gitAccount, by, person] = [field('text'), field('session'), field('for'), field('branch'), field('gitAccount'), field('by'), field('person')]
    const named = said['branch'] !== undefined
    const as = said['gitAccount'] !== undefined
    const guest = said['guest'] !== undefined
    const agent = said['agent'] !== undefined
    const direct = said['direct'] !== undefined
    if (text === undefined || (session === undefined) === (what === undefined) || (named && (branch === undefined || session !== undefined)) || (as && (gitAccount === undefined || /\s/.test(gitAccount) || session !== undefined)) || (said['by'] !== undefined && (by === undefined || /\s/.test(by))) || (guest && (said['guest'] !== true || by === undefined || session !== undefined)) || (agent && (said['agent'] !== true || by === undefined || session !== undefined || guest)) || (said['person'] !== undefined && (person === undefined || /\s/.test(person) || !agent)) || (direct && said['direct'] !== true))
      return 'an item of the list is no { "session": "<id>", "text": "…" } and no { "for": "<what>", "text": "…" }, with "branch" and "gitAccount" (a username) only beside "for", "by" a username and "direct": true beside either, and "guest": true, or "agent": true with "person" (a username), beside "for" and "by"'
    if (session !== undefined) {
      const before = sessions.get(session)
      sessions.set(session, { texts: [...(before?.texts ?? []), text], by: [...(before?.by ?? []), by], direct: direct || before?.direct === true })
    } else {
      // What a session is for named twice, as one account: its words joined, on the first branch named.
      const key = `${what}\n${gitAccount?.toLowerCase() ?? ''}`
      const before = starts.get(key)
      const on = before?.branch ?? branch
      starts.set(key, { for: what!, texts: [...(before?.texts ?? []), text], ...(on !== undefined ? { branch: on } : {}), ...(gitAccount !== undefined ? { gitAccount } : {}), direct: direct || before?.direct === true, callers: [...(before?.callers ?? []), by !== undefined ? { by, ...(agent ? { agent: true as const } : {}), ...(person !== undefined ? { person } : {}), ...(guest ? { guest: true as const } : {}) } : undefined] })
    }
  }
  return {
    resumes: [...sessions].map(([session, { texts, by, direct }]) => ({ session, text: texts.join('\n\n'), ...onePerson(by), ...(direct ? { direct } : {}) })),
    // A new session is its first caller's, when several called for it at once.
    starts: [...starts.values()].map(({ for: what, texts, branch, gitAccount, direct, callers }) => ({ for: what, text: texts.join('\n\n'), ...(branch !== undefined ? { branch } : {}), ...(gitAccount !== undefined ? { gitAccount } : {}), ...callers.find(one => one !== undefined), ...(direct ? { direct } : {}) })),
  }
}

/** Whose words an item named twice is, when every time named the same one person: no one when they are several, or nobody said. */
function onePerson(by: readonly (string | undefined)[]): { by?: string } {
  const first = by[0]
  return first !== undefined && by.every(one => one?.toLowerCase() === first.toLowerCase()) ? { by: first } : {}
}

/**
 * What a session is handed with its prompt when a check started it: {@link FOUND_OPENING}, then what
 * the check printed, so an agent whose automation asks for the new thing has it. The automation's prompt
 * stays the command alone: it is what the session is counted under.
 *
 * A NUL character is dropped: the text travels as a command-line argument, which can hold none.
 * Output past {@link FOUND_MAX} characters is cut at the end of the last whole line that fits,
 * mid-line when its first line alone is longer. A last line then says how much was printed and
 * the time the check was given: the next check asks from this session's start, so what was cut is
 * found again only by an agent that asks from that earlier time itself.
 */
export function checkFound(stdout: string, lastRun: string): string {
  return `${FOUND_OPENING}\n${foundOutput(stdout, lastRun)}`
}

/** What a check printed, as a session is handed it and as a person trying the check is shown it: without NUL characters and outer blank lines, cut when it is long, the cut said in a last line. */
function foundOutput(stdout: string, lastRun: string): string {
  const printed = stdout.replaceAll('\0', '').trim()
  if (printed.length <= FOUND_MAX) return printed
  const fits = printed.slice(0, FOUND_MAX)
  // A line that ends exactly at the limit is whole: the line end is the next character.
  const lineEnd = printed[FOUND_MAX] === '\n' ? FOUND_MAX : fits.lastIndexOf('\n')
  const shown = lineEnd > 0 ? fits.slice(0, lineEnd) : fits
  return `${shown}\n(cut: the check printed ${printed.length} characters, these are the first ${shown.length}; it asked what is new since ${lastRun})`
}

/**
 * What is said before a check's output. The agent has never seen the check, and a check may print
 * only a sign that there is work (one issue of five that changed): so the words say what the
 * output is, and that the command, not the output, says what the work is.
 */
export const FOUND_OPENING = 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.'

/**
 * What a session of an automation kept on this computer is handed with its prompt: the automation's
 * text, and after it, when a check started the session, the sentence that says so and what the check
 * printed.
 */
export function ownAttached(text: string, found?: { stdout: string; lastRun: string }): string {
  return found ? `${text}\n\n${FOUND_OPENING_OWN}\n${foundOutput(found.stdout, found.lastRun)}` : text
}

/** What is said before a check's output to a session of an automation kept on this computer: its work is said by the text above, not by a command. */
export const FOUND_OPENING_OWN = 'The scheduler starts this because its check printed what is below. It says why this session started; what the work is, the text above says.'

/**
 * What a session an automation resumes is told: its command, as a session it starts is sent, then
 * {@link RESUMED_OPENING} and the check's words for that session; for an automation kept on this
 * computer, its name, its text, then the opening and the words. One text: a resume takes no
 * attached text.
 */
export function resumeText(automation: Pick<Automation, 'name' | 'text'>, words: string, lastRun: string): string {
  const found = foundOutput(words, lastRun)
  const said = automation.text !== undefined ? `${automation.text}\n\n${RESUMED_OPENING_OWN}\n${found}` : `${RESUMED_OPENING}\n${found}`
  return `${promptOf(automation)}\n\n${said}`
}

/** What is said before the check's words to a session an automation resumes: the session has never seen the check, and the command, not the words, says what the work is. */
export const RESUMED_OPENING = 'The scheduler continues this session with this command because its check said what is below for it. It says why the session continues; what the work is, the command says.'

/** The same for a session an automation kept on this computer resumes: its work is said by the text above. */
export const RESUMED_OPENING_OWN = 'The scheduler continues this session with this because its check said what is below for it. It says why the session continues; what the work is, the text above says.'

/** How much of why a tried check failed is answered, in characters. */
const ERROR_MAX = 500

/** What trying a check answered. */
export interface Tried {
  /** The time the check was given as `$LAST_RUN`. */
  lastRun: string
  /** Whether the check ran to its end without an error. */
  ran: boolean
  /** Whether what it printed would start an agent. */
  due: boolean
  /** What it printed, cut as a session is handed it, with the line that says it was cut. */
  printed: string
  /** Why it did not run, when it did not: that it took too long, or {@link checkFailure}. */
  error?: string
}

/**
 * Run a check once, as the tick would, and say what it printed and whether an agent would start:
 * nothing is saved and nothing is started. It asks what is new since a day ago. A try has less
 * time than a tick gives a check ({@link TRY_TIMEOUT_MS}): whoever asks, a dashboard, waits for
 * the answer, and gives up before a tick would.
 */
export async function tryCheck(repo: string, shell: string, now: Date, check: typeof runCheck = runCheck, budgetMs: number = TRY_TIMEOUT_MS): Promise<Tried> {
  const lastRun = lastRunValue(neverStartedSince(now))
  const started = Date.now()
  const checked = await check(repo, shell, budgetMs, lastRun)
  const printed = foundOutput(checked.stdout, lastRun)
  if (checked.ok) return { lastRun, ran: true, due: isDue(checked.stdout), printed }
  const said = checkFailure(checked.stderr)
  const error = Date.now() - started >= budgetMs ? `it took longer than ${budgetMs / 1000} seconds` : said.length > ERROR_MAX ? `${said.slice(0, ERROR_MAX)}…` : said
  return { lastRun, ran: false, due: false, printed, error }
}
