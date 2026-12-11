import { Refused, UsageError, helpRows, helpText, parseCommandArgs, runCommandLine, type Command, type Failure } from '@openagt/hooks/command'
import { errorMessage } from '@openagt/git-branches'
import { ghAs, nodeGhRunner, workingGh, type GhRunner } from '@openagt/github'
import { listReplies, seenArgs } from './replies.js'
import { listAnswering, listNewIssues } from './issues.js'
import { clear, leftPath, open, owe, OWED_ENV, readLeft, readOwed, updateOwed } from './owed.js'

/**
 * The command the plugin's scheduler row checks GitHub with (#2394): what came for this machine's
 * agents on the project's open issues and pull requests, and the calls on the ones closed last. It answers as every OpenAgent command
 * does (`runCommandLine`), and reads as one of OpenAgent's own GitHub accounts, as `github`'s
 * commands do, never as the person's `gh`. What it puts on a thread (a 👀) it puts as the account of
 * the run the thread goes to: OpenAgent acts on GitHub only as an agent's account.
 */

export const USAGE = `usage: github-auto-reply <command>

${helpRows([
  ['replies [--since <iso>]', `what came on the open issues and pull requests this machine's agents worked on, since each agent ended: maintainers' words that call the agent with /agent, or with @ and the login of one of OpenAgent's GitHub accounts (not a person's own, signed in here as them: an @ of it names the person), a new run for such a call working as that account; on an agent's own pull request (one whose branch a run of this machine made) every maintainer's comment, review and line comment, /agent or not, commits someone else pushed (not an agent's: by one of OpenAgent's accounts or with Claude's trailer; no merge), for the agent to review in a table rated 0 to 10, checks that turned red and a conflict once the base branch moved; on the issues and pull requests closed or merged last, only a call, the run told the thread is closed; on the discussions changed last, as on an issue, a reply in the thread of the comment it replies to, the run started for a call told to answer in that thread (github comment <number> --reply-to); never an agent's own words, nor anyone's but a maintainer's; [{ run, text, by? }], one per run, read from the project's run records; with --since, also [{ for, text, branch?, gitAccount?, by? }] for each issue, pull request or discussion no run was on, where a maintainer called the agent since then, but for a call someone other than its writer put 👀 on since (an agent elsewhere took it): the check of the plugin's scheduler row. On a machine shared by a team, such a run works as the GitHub account the last caller added in Settings › Accounts (gitAccount); a caller on no team or with no account starts none, and nothing is put on the thread. Each comment and review handed gets 👀 once its run really goes on with it, put as that run's GitHub account, never a person's; one not taken yet (the row's cap held, no quota) is handed again at the next look. An account that cannot write to the project pushes to its fork (git remote set-url --push origin <fork>): that fork's pull requests are then this machine's. by is whose words an item is, when it is one person's: the run's log says the scheduler started it, or went on with it, for them`],
  ['issues --since <iso>', `the open issues opened since <iso> that an agent answers: none a run of this machine is for, nor one a maintainer's /agent or @ and one of OpenAgent's agent accounts calls the agent on as it opens (replies starts that run), nor one someone other than whoever opened it put 👀 on (an agent took it), one one of OpenAgent's accounts opened (whatever its body says), one an agent commented on, from any machine, or one a maintainer commented on; [{ for, text, by?, gitAccount?, person? }], newest first, at most 20: the check of the answer-issue row. Whoever opened an issue is its run's caller: on a machine shared by a team, a teammate with an agent account here has their own agent answer it, as that account (gitAccount), the run theirs (by); anyone else's issue, and a teammate's with no agent account here, is answered as the account runs use`],
  ['answering', `the issues an answer-issue run of this machine is answering now, read from the project's run records: [{ for, run }], the issue's address and the run's id. Such an issue is that run's to ticket: update-tickets makes none for it`],
  ['owed', `in a run: the comments OpenAgent handed the run, and the words not calling it that it took (seen), that are not cleared yet, [{ url, said, handed }]`],
  ['owed done <address> [--how <text>]', `in a run: clear the comment at <address> (its address on GitHub, as the run was handed it): it is answered, or what it asks is done; --how says how, when no reply of yours links to it. A reply of yours in its thread, or one that links to it or quotes it, clears it by itself`],
  ['seen <address>', `in a run: put your 👀 on words you were handed that do not call you (OpenAgent puts none on those: they may be people talking to each other, or to themselves), once you decide they are for you and go on with them, as the GitHub account the run works as, so their writer sees you took them; you owe them from then on, as a call (owed): <address> is theirs on GitHub, as you were handed them. A call you were handed already has OpenAgent's 👀: it is answered as already acknowledged, and nothing is put`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a run of the CLI sees. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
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
}

/** A failure no command meant: GitHub, or `gh` talking to it, said no in a way no rule names. */
const GIT_HOST_FAILED: Failure = { reason: 'git-host-failed', detail: errorMessage }

const COMMANDS: Record<string, Command<[Context]>> = {
  replies: async (args, { cwd, gh, env }) => {
    const { values } = parseCommandArgs(args, { since: { type: 'string' } }, 0)
    if (values.since !== undefined && Number.isNaN(Date.parse(values.since))) throw new UsageError(`--since is a time, like 2026-10-09T10:00:00Z, not "${values.since}"`)
    const working = await workingGh({ gh, cwd, env })
    try {
      // A run with no account of its own worked as the account runs use: its 👀 too.
      const actAs = async (login: string | undefined) => (login === undefined ? working : ghAs(login, { gh, cwd, env }))
      return await listReplies(cwd, { gh: working, actAs, ...(values.since !== undefined ? { since: values.since } : {}) })
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'git-host-failed', detail }, `the pull requests could not be read: ${detail}`)
    }
  },
  issues: async (args, { cwd, gh, env }) => {
    const { values } = parseCommandArgs(args, { since: { type: 'string' } }, 0)
    if (values.since === undefined || Number.isNaN(Date.parse(values.since))) throw new UsageError(`--since is a time, like 2026-10-09T10:00:00Z, not "${values.since ?? ''}"`)
    const working = await workingGh({ gh, cwd, env })
    try {
      return await listNewIssues(cwd, { gh: working, since: values.since })
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'git-host-failed', detail }, `the issues could not be read: ${detail}`)
    }
  },
  answering: async (args, { cwd }) => {
    parseCommandArgs(args, {}, 0)
    return await listAnswering(cwd)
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
  seen: async (args, { cwd, gh, env }) => {
    const { positionals } = parseCommandArgs(args, {}, 1, 1)
    const url = positionals[0]!
    const left = await readLeft(leftPath(owedFile(env)))
    const words = left.find(line => line.url === url)
    // A call OpenAgent handed the run got its 👀 as it was handed, and is owed already: nothing to put, and nothing failed.
    if (words === undefined && (await readOwed(owedFile(env))).some(line => line.url === url)) return { ok: true, note: ALREADY_SEEN }
    if (words === undefined) {
      const urls = left.map(line => line.url)
      throw new Refused({ ok: false, reason: 'not-left', left: urls }, urls.length > 0 ? `you were handed no words that do not call you at ${url}; these are: ${urls.join(', ')}` : `you were handed no words that do not call you at ${url}: OpenAgent puts the 👀 on the ones that call you`)
    }
    // As the account the run works as (its GH_CONFIG_DIR), never a person's.
    const working = await workingGh({ gh, cwd, env })
    await working(seenArgs([words.id]), cwd)
    // Taken, they are owed as a call is: the look clears them once the run's reply answers them.
    await updateOwed(owedFile(env), lines => owe(lines, [{ url: words.url, said: words.said, handed: new Date().toISOString() }]))
    return { ok: true }
  },
}

/** What `seen` answers for a call the run was handed: OpenAgent put its 👀 on it then. */
export const ALREADY_SEEN = 'already acknowledged: OpenAgent put its 👀 on this call when it handed it to you'

/** The run's owed list, as its environment names it: none outside a run OpenAgent started with the plugin on. */
function owedFile(env: NodeJS.ProcessEnv): string {
  const path = env[OWED_ENV]
  if (path === undefined || path === '') throw new Refused({ ok: false, reason: 'not-in-a-run' }, `owed runs in a session OpenAgent started with GitHub replies on: ${OWED_ENV} names no list`)
  return path
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const context: Context = { cwd: io.cwd, gh: deps.gh ?? nodeGhRunner(), env: deps.env ?? process.env }
  return runCommandLine(argv, io, { program: 'github-auto-reply', usage: USAGE, commands: COMMANDS, failure: GIT_HOST_FAILED }, context)
}
