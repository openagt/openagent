import { Refused, UsageError, helpRows, helpText, parseCommandArgs, runCommandLine, type Command, type Failure } from '@openagt/hooks/command'
import { errorMessage } from '@openagt/git-branches'
import { accountToken, ghAs, nodeGhRunner, workingGh, type GhRunner } from '@openagt/github'
import { lookMissed } from './missed.js'
import { listReplies, workingArgs } from './replies.js'
import { signalComments } from './signal.js'
import { listAnswered, listAnswering, listNewIssues } from './issues.js'
import { clear, open, OWED_ENV, readOwed, updateOwed } from './owed.js'

/**
 * The command the plugin's scheduler row checks GitHub with (#2394): what came for this machine's
 * agents on the project's open issues and pull requests, and the calls on the ones closed last. It answers as every OpenAgent command
 * does (`runCommandLine`), and reads as one of OpenAgent's own GitHub accounts, as `github`'s
 * commands do, never as the person's `gh`. What it puts on a thread (a 👀) it puts as the account of
 * the run the thread goes to: OpenAgent acts on GitHub only as an agent's account.
 */

export const USAGE = `usage: github-auto-reply <command>

${helpRows([
  ['replies [--since <iso>]', `what came on the open issues and pull requests this machine's agents worked on, since each agent ended: maintainers' words that call the agent with /agent, or with @ and the login of one of OpenAgent's GitHub accounts (not a person's own, signed in here as them: an @ of it names the person), a new run for such a call working as that account; on an agent's own pull request (one whose branch a run of this machine made) every maintainer's comment, review and line comment, /agent or not, commits someone else pushed (not an agent's: by one of OpenAgent's accounts or with Claude's trailer; no merge), for the agent to review in a table rated 0 to 10, checks that turned red and a conflict once the base branch moved; on the issues and pull requests closed or merged last that no run is on, only a call, the run told the thread is closed; on any thread an agent takes part in, open or closed, every maintainer's word that goes to no caller's run: on an issue, to the last run that works on it, whatever started it (it was started for it, claimed the ticket whose Issue: line links it, commented on it, or opened a pull request that closes it), else to the run that opened the thread, as its log tells, else to the last one started for it or that wrote there, else, with --since, to a new run that takes it over, where one of OpenAgent's accounts opened it, or wrote on it and it is still open; on the discussions changed last, as on an issue, a reply in the thread of the comment it replies to, the run started for a call told to answer in that thread (github comment <number> --reply-to); the text of a thread as a person edited it counts as a comment of theirs, for a day; never an agent's own words, nor anyone's but a maintainer's; [{ run, text, by? }], one per run, read from the project's run records; with --since, also [{ for, text, branch?, gitAccount?, by? }] for each issue, pull request or discussion no run was on, where a maintainer called the agent since then, but for a call someone other than its writer put 👀 on since (an agent elsewhere took it): the check of the plugin's scheduler row. On a machine shared by a team, such a run works as the GitHub account the last caller added in Settings › Accounts (gitAccount); a caller on no team or with no account starts none, and nothing is put on the thread. Words that begin with @ and a person, and call no agent, are for that person: a run has them as context only, owed nothing, and an ended one is not woken for them, though they get their 👀 at once. Each other comment and review handed gets 👀 as it is handed, put as its run's GitHub account, never a person's; one no run took yet (the row's cap held, no quota) keeps it, and is handed again at each look until a run takes it. An account that cannot write to the project pushes to its fork (git remote set-url --push origin <fork>): that fork's pull requests are then this machine's. by is whose words an item is, when it is one person's: the run's log says the scheduler started it, or went on with it, for them. A 👀 GitHub refuses is put again at the next looks. Every five minutes it also asks GitHub which maintainers' comments of the last day, over five minutes old, have no 👀 where an agent takes part: each is a bug of this check, handed to nobody; stderr says each once with why, as it does each comment that rightly reaches no agent`],
  ['signal', `a line each time a comment on an issue or a pull request, or on a line of one, is written, edited or deleted, within about three seconds, until standard input ends: the signal of the replies row, whose check then looks at once. Discussions, and a review with no comment on a line, give none: the check finds them every 15 seconds`],
  ['issues --since <iso>', `the open issues opened since <iso> that an agent answers: none a run of this machine is for, nor one a maintainer's /agent or @ and one of OpenAgent's agent accounts calls the agent on as it opens (replies starts that run), nor one someone other than whoever opened it put 👀 on (an agent took it), one one of OpenAgent's accounts opened (whatever its body says), one an agent commented on, from any machine, or one a maintainer other than whoever opened it commented on, or whoever opened it called the agent in, in a comment; [{ for, text, by?, gitAccount?, person? }], newest first, at most 20: the check of the answer-issue row. Whoever opened an issue is its run's caller: on a machine shared by a team, a teammate with an agent account here has their own agent answer it, as that account (gitAccount), the run theirs (by); anyone else's issue, and a teammate's with no agent account here, is answered as the account runs use Each issue gets 👀 as it is first listed, put as its run's GitHub account, never a person's, and so does each comment its opener wrote in it, as it is first seen; one no run took yet keeps it, and is listed again at each look until a run takes it`],
  ['answering', `the issues a run of this machine is answering or working on now: an answer-issue run's, read from the project's run records, and one the replies look found a run works on (it was started for it, claimed the ticket whose Issue: line links it, commented on it, or opened a pull request that closes it); [{ for, run }], the issue's address and the run's id: running, or handed words by the replies look, that it goes on with in a moment. Such an issue is that run's: update-tickets makes no ticket for it`],
  ['answered', `the issues a run of this machine answered or worked on, as answering finds them: [{ for, run, endedAt, lookedAt? }], the issue's address, the id of the last such run that ended and when it ended, and, while the replies look is looking, when it last read every thread. What changed on such an issue before the run ended is that run's doing, its own comments; what changed after lookedAt the look has not read yet, and may hand the run: update-tickets counts only a change between the two`],
  ['owed', `in a run: the comments OpenAgent handed the run, the words not calling it among them, that are not cleared yet, [{ url, said, handed }]`],
  ['working <address>', `in a run: put 🚀 on the comment at <address> (its address on GitHub, as the run was handed it), as the run's GitHub account, beside OpenAgent's 👀: you work on it, and its writer sees so with no comment that says it. On the new issue an answer-issue run answers, and on the comments its opener wrote in it, OpenAgent puts it as the run starts`],
  ['owed done <address> [--how <text>]', `in a run: clear the comment at <address> (its address on GitHub, as the run was handed it): it is answered, or what it asks is done, or it is not for you and you leave it; --how says how, when no reply of yours links to it. A reply of yours in its thread, or one that links to it or quotes it, clears it by itself`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a run of the CLI sees. */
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
    try {
      return await listReplies(cwd, { gh: working, actAs: accountGh(working, { cwd, gh, env }), missed: lookMissed, log, ...(values.since !== undefined ? { since: values.since } : {}) })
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
  issues: async (args, { cwd, gh, env }) => {
    const { values } = parseCommandArgs(args, { since: { type: 'string' } }, 0)
    if (values.since === undefined || Number.isNaN(Date.parse(values.since))) throw new UsageError(`--since is a time, like 2026-10-09T10:00:00Z, not "${values.since ?? ''}"`)
    const working = await workingGh({ gh, cwd, env })
    try {
      return await listNewIssues(cwd, { gh: working, actAs: accountGh(working, { cwd, gh, env }), since: values.since })
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'git-host-failed', detail }, `the issues could not be read: ${detail}`)
    }
  },
  answering: async (args, { cwd }) => {
    parseCommandArgs(args, {}, 0)
    return await listAnswering(cwd)
  },
  answered: async (args, { cwd }) => {
    parseCommandArgs(args, {}, 0)
    return await listAnswered(cwd)
  },
  working: async (args, { cwd, gh, env }) => {
    const [url] = parseCommandArgs(args, {}, 1).positionals as [string]
    const owed = open(await readOwed(owedFile(env)))
    const line = owed.find(one => one.url === url)
    if (line === undefined) {
      const urls = owed.map(one => one.url)
      throw new Refused({ ok: false, reason: 'not-owed', owed: urls }, `${url} is no comment you owe${urls.length > 0 ? ` (these are: ${urls.join(', ')})` : ''}`)
    }
    if (line.id === undefined) throw new Refused({ ok: false, reason: 'no-id' }, `the comment at ${url} was handed with no id on GitHub to put 🚀 on: go on without it`)
    // As the run's own account, as every 👀 of OpenAgent's is: never a person's.
    await (await workingGh({ gh, cwd, env }))(workingArgs(line.id), cwd)
    return { ok: true }
  },
  owed: async (args, { env }) => {
    const { values, positionals } = parseCommandArgs(args, { how: { type: 'string' } }, 0, 2)
    const path = owedFile(env)
    if (positionals.length === 0) {
      if (values.how !== undefined) throw new UsageError('--how goes with owed done')
      return open(await readOwed(path)).map(({ url, said, handed }) => ({ url, said, handed }))
    }
    const [what, url] = positionals
    if (what !== 'done' || url === undefined) throw new UsageError('owed done <address>: the comment\'s address, as you were handed it')
    if (!open(await readOwed(path)).some(line => line.url === url)) {
      const owed = open(await readOwed(path)).map(line => line.url)
      throw new Refused({ ok: false, reason: 'not-owed', owed }, owed.length > 0 ? `no open comment is at ${url}; these are: ${owed.join(', ')}` : `no open comment is at ${url}: nothing is owed`)
    }
    const lines = await updateOwed(path, lines => clear(lines, url, new Date().toISOString(), values.how ?? 'done'))
    return { ok: true, open: open(lines).length }
  },
}

/** `gh` as one of OpenAgent's accounts, for a check's 👀: a run with no account of its own works as the account runs use (`working`), and its 👀 is put as it. */
function accountGh(working: GhRunner, { gh, cwd, env }: Omit<Context, 'log' | 'io'>): (login: string | undefined) => Promise<GhRunner> {
  return async login => (login === undefined ? working : ghAs(login, { gh, cwd, env }))
}

/** The run's owed list, as its environment names it: none outside a run OpenAgent started with the plugin on. */
function owedFile(env: NodeJS.ProcessEnv): string {
  const path = env[OWED_ENV]
  if (path === undefined || path === '') throw new Refused({ ok: false, reason: 'not-in-a-run' }, `owed runs in a session OpenAgent started with GitHub replies on: ${OWED_ENV} names no list`)
  return path
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const context: Context = { cwd: io.cwd, gh: deps.gh ?? nodeGhRunner(), env: deps.env ?? process.env, log: io.stderr, io }
  return runCommandLine(argv, io, { program: 'github-auto-reply', usage: USAGE, commands: COMMANDS, failure: GIT_HOST_FAILED }, context)
}
