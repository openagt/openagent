import { createPlugins, loadHandedDown } from '@openagt/plugins'
import { Refused, UsageError, helpRows, helpText, parseCommandArgs, runCommandLine, type Command, type Failure } from '@openagt/command'
import { errorMessage } from '@openagt/git'
import { accountToken, ghAs, nodeGhRunner, workingGh, type GhRunner } from '@openagt/github'
import { leftArgs, listReplies, workingArgs } from './replies.js'
import { signalComments } from './signal.js'
import { listNewThreads } from './issues.js'
import { clear, open, OWED_ENV, readOwed, updateOwed, type OwedLine } from './owed.js'
import { putRocket } from './unanswered.js'

/**
 * The command the plugin's automation checks GitHub with (#2394): what came for this computer's
 * agents on the project's open issues and pull requests, the calls on the ones closed last, and the new issues an agent answers. It answers as every OpenAgent command
 * does (`runCommandLine`), and reads as one of OpenAgent's own GitHub accounts, as `github`'s
 * commands do, never as the person's `gh`. What it puts on a thread (a 👀) it puts as the account of
 * the session the thread goes to: OpenAgent acts on GitHub only as an agent's account.
 */

export const USAGE = `usage: github-auto-reply <command>

${helpRows([
  ['replies [--since <iso>]', `what came on the open issues and pull requests this computer's agents worked on, since each agent ended: maintainers' words that call the agent with /agent, or with @ and the login of one of OpenAgent's GitHub accounts (not a person's own, signed in here as them: an @ of it names the person), a new session for such a call working as that account; on an agent's own pull request (one whose branch a session of this computer made) every maintainer's comment, review and line comment, /agent or not, commits someone else pushed (not an agent's: by one of OpenAgent's accounts or with Claude's trailer; no merge), for the agent to review in a table rated 0 to 10, checks that turned red, a conflict once the base branch moved, and its merge, for the agent to go on with what waited for it (not one the agent pressed itself); on the issues and pull requests closed or merged last that no session is on, only a call, the session told the thread is closed; on any thread an agent takes part in, open or closed, every maintainer's word that goes to no caller's session: on an issue, to the last session that works on it, whatever started it (it was started for it, is assigned to it, commented on it, or opened a pull request that closes it), else to the session that opened the thread, as its log tells, else to the last one started for it or that wrote there, else, with --since, to a new session that takes it over, where one of OpenAgent's accounts opened it, or wrote on it and it is still open; on the discussions changed last, as on an issue, a reply in the thread of the comment it replies to, the session started for a call told to answer in that thread (github comment <number> --reply-to); the text of a thread as a person edited it counts as a comment of theirs, for a day; never an agent's own words, nor anyone's but a maintainer's; [{ session, text, by?, direct? }], one per session, read from the project's session records; with --since, also [{ for, text, branch?, gitAccount?, by?, direct? }] for each issue, pull request or discussion no session was on, where a maintainer called the agent since then, but for a call an agent's account (its login ends in -agent, or the call names it) other than its writer put 👀 on since (an agent elsewhere took it); and with --since, a new session for each open issue and discussion opened since then that an agent answers, of the 20 of each opened last, oldest first, as a call of whoever opened it: none a session of this computer is for, nor one that calls the agent as it opens (the session is that call's), one an agent's account (its login ends in -agent) other than whoever opened it put 👀 on (an agent took it), one one of OpenAgent's accounts opened (whatever its body says, but a report from OpenAgent's dashboard posted for someone who can write to the project, which is theirs), one an agent commented on, from any computer, or one a maintainer other than whoever opened it commented on, or whoever opened it called the agent in, in a comment; only one someone who can write to the project opened. The session is told the issue and the comments its opener wrote in it, each with its address, and owes them, as a call; each gets 👀 as it is first listed, as the session's account, and is listed again at each look until a session takes it. This is the check of the plugin's scheduler row. On a computer shared by a team, such a session works as the GitHub account the last caller added in Settings › Accounts (gitAccount); a caller on no team or with no account starts none, and nothing is put on the thread. Words that name a person with @ may be for that person: the session is told so, and tells. Each comment and review handed gets 👀 as it is handed, put as its session's GitHub account, never a person's; one no session took yet (the automation's cap held, no usageLimit) keeps it, and is handed again at each look until a session takes it. An account that cannot write to the project pushes to its fork (git remote set-url --push origin <fork>): that fork's pull requests are then this computer's. What nobody asks for has boxes in Settings › Auto reply. A new issue or discussion is listed only where a person switched auto reply on for the project's repo, which is off at first, and left its box ticked, and only when it was opened since. A red check, a conflict, pushed commits and the merge of an agent's own pull request are listed in every repo, unless a person unticked their box. direct says that a comment or a review of a person is among an item's words, which no limit on automations holds back: a new issue, a red check, a conflict, a push and a merge are no direct instruction. by is whose words an item is, when it is one person's: the session's log says the scheduler started it, or went on with it, for them. Every comment is kept in an inbox until a session has it and it has its 👀, or it is for no agent; what is neither is tried again at the next looks, and stderr says once each that is still there after a minute, and why, as it does each comment that rightly reaches no agent. No 👀 stays alone: one a session answered with no 🚀 gets it; and a comment of OpenAgent's own says so, and why, where no session could start within 10 minutes, or one ended with no answer after it was woken for it once`],
  ['signal', `a line each time a comment on an issue or a pull request, or on a line of one, is written, edited or deleted, within about three seconds, until standard input ends: the signal of the replies automation, whose check then looks at once. Discussions, and a review with no comment on a line, give none: the check finds them every 15 seconds`],
  ['owed', `in a session: the comments OpenAgent handed the session, the words not calling it among them, that are not cleared yet, [{ url, said, handed }]`],
  ['working <address>', `in a session: put 🚀 on the comment at <address> (its address on GitHub, as the session was handed it), as the session's GitHub account, beside OpenAgent's 👀: you answer it or act on it, as on an "ok" to your plan, and its writer sees so with no comment that says it`],
  ['left <address>', `in a session: put ❤️ on the comment at <address> (its address on GitHub, as the session was handed it), as the session's GitHub account, and clear it: you read it, and it changes nothing in what you do and needs no answer, or is not for you, and its writer sees so`],
  ['owed done <address> [--how <text>]', `in a session: clear the comment at <address> (its address on GitHub, as the session was handed it): it is answered, or what it asks is done, and gets your 🚀 when it has none; --how says how, when no reply of yours links to it. A reply of yours in its thread, or one that links to it or quotes it, clears it by itself`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a session of the CLI sees. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** Ends once standard input does, which is read from then on: asked for by `signal` alone. */
  inputEnd?: () => AbortSignal
}

/** What the command works with besides its command line, swapped in tests. */
export interface CliDeps {
  gh?: GhRunner
  env?: NodeJS.ProcessEnv
}

interface Context {
  cwd: string
  gh: GhRunner
  env: NodeJS.ProcessEnv
  /** Where the check says what the scheduler's log keeps: the comments that reach no agent, and why. */
  log: (line: string) => void
  io: CliIo
}

/** A failure no command meant: GitHub, or `gh` talking to it, said no in a way no rule names. */
const GIT_HOST_FAILED: Failure = { reason: 'git-host-failed', detail: errorMessage }

const COMMANDS: Record<string, Command<[Context]>> = {
  replies: async (args, { cwd, gh, env, log }) => {
    const { values } = parseCommandArgs(args, { since: { type: 'string' } }, 0)
    if (values.since !== undefined && Number.isNaN(Date.parse(values.since))) throw new UsageError(`--since is a time, like 2026-10-09T10:00:00Z, not "${values.since}"`)
    const working = await workingGh({ gh, cwd, env })
    const actAs = accountGh(working, { cwd, gh, env })
    // The plugins of the OpenAgent that started this command: none outside it, and its settings alone.
    const plugins = (await loadHandedDown()) ?? createPlugins([])
    try {
      const replies = await listReplies(cwd, plugins, { gh: working, actAs, log, ...(values.since !== undefined ? { since: values.since } : {}) })
      // A new issue or discussion no session is on yet starts one, as a call does: one automation answers both (#3024).
      return values.since === undefined ? replies : [...replies, ...(await listNewThreads(cwd, plugins.settings, { gh: working, actAs, log, since: values.since }))]
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'git-host-failed', detail }, `the pull requests could not be read: ${detail}`)
    }
  },
  signal: async (args, { cwd, gh, env, log, io }) => {
    parseCommandArgs(args, {}, 0)
    const { token } = await accountToken(cwd, undefined, gh, env)
    const repo = (await (await workingGh({ gh, cwd, env }))(['api', 'repos/{owner}/{repo}', '--jq', '.full_name'], cwd)).trim()
    await signalComments({ repo, token, log, signal: () => io.stdout('{"changed":true}'), until: io.inputEnd?.() ?? new AbortController().signal })
    return { ok: true }
  },
  working: async (args, { cwd, gh, env }) => {
    const [url] = parseCommandArgs(args, {}, 1).positionals as [string]
    const line = await owedLine(owedFile(env), url)
    if (line.id === undefined) throw new Refused({ ok: false, reason: 'no-id' }, `the comment at ${url} was handed with no id on GitHub to put 🚀 on: go on without it`)
    // As the session's own account, as every 👀 of OpenAgent's is: never a person's.
    await (await workingGh({ gh, cwd, env }))(workingArgs(line.id), cwd)
    return { ok: true }
  },
  left: async (args, { cwd, gh, env }) => {
    const [url] = parseCommandArgs(args, {}, 1).positionals as [string]
    const path = owedFile(env)
    const line = await owedLine(path, url)
    // One handed with no id on GitHub has nothing to put ❤️ on: it is cleared all the same.
    if (line.id !== undefined) await (await workingGh({ gh, cwd, env }))(leftArgs(line.id), cwd)
    const lines = await updateOwed(path, lines => clear(lines, url, new Date().toISOString(), 'left'))
    return { ok: true, open: open(lines).length }
  },
  owed: async (args, { cwd, gh, env }) => {
    const { values, positionals } = parseCommandArgs(args, { how: { type: 'string' } }, 0, 2)
    const path = owedFile(env)
    if (positionals.length === 0) {
      if (values.how !== undefined) throw new UsageError('--how goes with owed done')
      return open(await readOwed(path)).map(({ url, said, handed }) => ({ url, said, handed }))
    }
    const [what, url] = positionals
    if (what !== 'done' || url === undefined) throw new UsageError('owed done <address>: the comment\'s address, as you were handed it')
    const owing = open(await readOwed(path))
    const line = owing.find(line => line.url === url)
    if (line === undefined) {
      const owed = owing.map(line => line.url)
      throw new Refused({ ok: false, reason: 'not-owed', owed }, owed.length > 0 ? `no open comment is at ${url}; these are: ${owed.join(', ')}` : `no open comment is at ${url}: nothing is owed`)
    }
    // An agent that did what it asks may not have put its 🚀: its 👀 would stay alone (#3469).
    if (line.id !== undefined) await putRocket(await workingGh({ gh, cwd, env }), [line.id], cwd)
    const lines = await updateOwed(path, lines => clear(lines, url, new Date().toISOString(), values.how ?? 'done'))
    return { ok: true, open: open(lines).length }
  },
}

/** `gh` as one of OpenAgent's accounts, for a check's 👀: a session with no account of its own works as the account sessions use (`working`), and its 👀 is put as it. */
function accountGh(working: GhRunner, { gh, cwd, env }: Omit<Context, 'log' | 'io'>): (login: string | undefined) => Promise<GhRunner> {
  return async login => (login === undefined ? working : ghAs(login, { gh, cwd, env }))
}

/** The open comment at `url` on the owed list at `path`; refused for an address the session does not owe, with the ones it does. */
async function owedLine(path: string, url: string): Promise<OwedLine> {
  const owed = open(await readOwed(path))
  const line = owed.find(one => one.url === url)
  if (line !== undefined) return line
  const urls = owed.map(one => one.url)
  throw new Refused({ ok: false, reason: 'not-owed', owed: urls }, `${url} is no comment you owe${urls.length > 0 ? ` (these are: ${urls.join(', ')})` : ''}`)
}

/** The session's owed list, as its environment names it: none outside a session OpenAgent started with the plugin on. */
function owedFile(env: NodeJS.ProcessEnv): string {
  const path = env[OWED_ENV]
  if (path === undefined || path === '') throw new Refused({ ok: false, reason: 'not-in-a-session' }, `owed runs in a session OpenAgent started with GitHub replies on: ${OWED_ENV} names no list`)
  return path
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const context: Context = { cwd: io.cwd, gh: deps.gh ?? nodeGhRunner(), env: deps.env ?? process.env, log: io.stderr, io }
  return runCommandLine(argv, io, { program: 'github-auto-reply', usage: USAGE, commands: COMMANDS, failure: GIT_HOST_FAILED }, context)
}
