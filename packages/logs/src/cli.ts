import { sessionsRootOf } from '@openagt/sessions/folder'
import { GIT_FAILED, Refused, UsageError, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, type Command } from '@openagt/command'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import { agentLines, isSessionId, publicCard, deleteSession, patchSession, readCard, readSessionDiary, sessionFiles, type SessionPatch } from '@openagt/sessions'
import { newestSessions, peopleAt, records, sessionAt, type ListedSessionHere } from './reads.js'
import { skillUseOf } from './skill-use.js'

/**
 * The command line over the package: the reads OpenAgent's pages do, for an agent (and a person)
 * in a shell, in any clone of the repository. An agent only reads: its session is recorded by the
 * process that ran it, not by the agent.
 *
 * OpenAgent reads and changes the sessions through the same command, so it needs no code of this
 * package: `--full` prints the whole record (the writer's `caller` key, every diary
 * line), and `delete` / `patch` are its Delete and Open-PR buttons, written
 * like the writer's own records. The package's own pages read through its server part
 * (`server.ts`), which reads as the command does (`reads.ts`).
 *
 * It answers as every OpenAgent command does (`runCommandLine`); a refusal here is a rule saying
 * no: there is no such session.
 */

/** How many sessions the bare command prints unless told otherwise: enough to see what happened lately, not the whole history. */
export const DEFAULT_LIMIT = 20

export const USAGE = `usage: logs [command]

${helpRows([
  ['(no command) [--branch <name>] [--limit N]', `the sessions, newest first (the newest ${DEFAULT_LIMIT} unless --limit says otherwise), each with the person it is kept under; a session with no project that had a copy of this repo is listed too, with "noProject": true; --branch keeps the sessions on one branch`],
  ['show <id>', 'one session: its card, and what the agent said, its result, how it ended, what it cost'],
  'For a dashboard that shows the sessions, not for an agent:',
  ['--full', `with either read: the whole card (with the writer's caller key) and, for show, every diary line`],
  ['people [--days N]', 'who works here: each person who started sessions (by the folder their sessions are kept in) or committed to the main branch, with their sessions of the last N days (30 unless said), what they cost, how many are going now and how many wait on an answer, their commits, the name git knows them by, and when they last did either'],
  ['skills [--days N]', 'which skills the agents used in the last N days (30 unless said): for each, how many times it was loaded or a session started with its command, in how many sessions, and when last'],
  ['delete <id>', 'remove a session, card and diary'],
  ['patch <id> [--branch <name>] [--pr <number> --pr-url <url>] [--landed <commit> --from <commit>]', 'set the branch the work landed on, and its pull request'],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a git failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a session of the CLI sees. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner()): Promise<number> {
  return runCommandLine(argv, io, { program: 'logs', usage: USAGE, commands: COMMANDS, bare: list, failure: GIT_FAILED }, io, git)
}

/** The bare command: the sessions, newest first, filtered and capped. */
const list: Command<[CliIo, GitRunner]> = async (args, io, git) => {
  const { values } = parseCommandArgs(args, { branch: { type: 'string' }, limit: { type: 'string' }, ...READ_FLAGS }, 0)
  const limit = values.limit === undefined ? DEFAULT_LIMIT : wholeAbove0('--limit', values.limit)
  // Each card with the person it is kept under, whichever way it is printed.
  const shown = ({ person, noProject, ...card }: ListedSessionHere) => ({ ...(values.full ? card : publicCard(card)), person, ...(noProject ? { noProject } : {}) })
  return (await newestSessions(await records(io.cwd, git), limit, values.branch)).map(shown)
}

/** The flag either read takes: how much it prints. */
const READ_FLAGS = { full: { type: 'boolean' } } as const

/** The flags of the reads of the last days, `people` and `skills`: how many days. */
const DAYS_FLAGS = { days: { type: 'string' } } as const

const COMMANDS: Record<string, Command<[CliIo, GitRunner]>> = {
  async skills(args, io, git) {
    const { values } = parseCommandArgs(args, DAYS_FLAGS, 0)
    const since = sinceDays(values.days)
    const { reader, dir } = await records(io.cwd, git)
    return skillUseOf(reader, dir, since)
  },
  async people(args, io, git) {
    const { values } = parseCommandArgs(args, DAYS_FLAGS, 0)
    return peopleAt(io.cwd, sinceDays(values.days), git)
  },
  async show(args, io, git) {
    const { values, positionals } = parseCommandArgs(args, READ_FLAGS, 1)
    const id = sessionIdArg(positionals[0]!)
    const at = await records(io.cwd, git)
    const found = await sessionAt(at, id)
    const card = found && (await readCard(at.reader, found.at, found.session))
    if (!found || !card) throw noSession(id)
    const diary = await readSessionDiary(at.reader, found.at, found.session)
    const where = found.noProject ? { noProject: true } : {}
    return values.full ? { ...card, ...where, diary } : { ...publicCard(card), ...where, diary: agentLines(diary) }
  },

  async delete(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const id = sessionIdArg(positionals[0]!)
    const root = await inRepo(() => sessionsRootOf(io.cwd, git))
    const written = await deleteSession(root, id, { git })
    if (!written.ok) throw new Refused({ ok: false, reason: 'write-failed', id, detail: written.error }, written.error)
    if (!written.found) throw noSession(id)
    return { ok: true, id }
  },

  async patch(args, io, git) {
    const { values, positionals } = parseCommandArgs(args, { branch: { type: 'string' }, pr: { type: 'string' }, 'pr-url': { type: 'string' }, landed: { type: 'string' }, from: { type: 'string' } }, 1)
    const id = sessionIdArg(positionals[0]!)
    if ((values.pr === undefined) !== (values['pr-url'] === undefined)) throw new UsageError('--pr and --pr-url go together')
    if (values.pr !== undefined && !/^\d+$/.test(values.pr)) throw new UsageError(`--pr takes the pull request's number, got ${values.pr}`)
    if ((values.landed === undefined) !== (values.from === undefined)) throw new UsageError('--landed and --from go together')
    for (const commit of [values.landed, values.from]) if (commit !== undefined && !/^[0-9a-f]{40}$/.test(commit)) throw new UsageError(`--landed and --from take full commit ids, got ${commit}`)
    if (values.landed !== undefined && values.branch !== undefined) throw new UsageError('--landed removes the branch: it does not go with --branch')
    const patch: SessionPatch = {
      ...(values.branch !== undefined ? { branch: values.branch } : {}),
      ...(values.pr !== undefined ? { pr: { number: Number(values.pr), url: values['pr-url']! } } : {}),
      ...(values.landed !== undefined ? { landed: { commit: values.landed, from: values.from! } } : {}),
    }
    if (Object.keys(patch).length === 0) throw new UsageError('patch needs --branch, --pr or --landed')
    const root = await inRepo(() => sessionsRootOf(io.cwd, git))
    if (await patchSession(root, id, patch, { git })) return { ok: true, id }
    if (!(await sessionFiles(root, id, { git }))) throw noSession(id)
    throw new Refused({ ok: false, reason: 'write-failed', id }, 'the patch did not land')
  },
}

function sessionIdArg(id: string): string {
  if (!isSessionId(id)) throw new UsageError(`not a session id: ${id}`)
  return id
}

function noSession(id: string): Refused {
  return new Refused({ ok: false, reason: 'no-session', id }, `no session is named ${id}`)
}

/** A flag's value that must be a whole number above 0: `--limit`, `--days`. */
function wholeAbove0(flag: string, value: string): number {
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new UsageError(`${flag} takes a whole number above 0, got ${value}`)
  return Number(value)
}

/** When the days a read looks back over began: `--days` of them, 30 unless said. */
function sinceDays(days: string | undefined): number {
  return Date.now() - (days === undefined ? 30 : wholeAbove0('--days', days)) * 86_400_000
}
