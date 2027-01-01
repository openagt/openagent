import { join } from 'node:path'
import { GIT_FAILED, Refused, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, commandReader, commandWrite, type Command } from '@openagt/command'
import { nodeDataFiles, type DataFiles } from '@openagt/local-data'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import { createPlugins, loadHandedDown } from '@openagt/plugins'
import { CLOSED_DIR, isTicketFile, META_FILE, nameInTickets, noTicketSaid, TICKETS_DIR, ticketOfPlan } from './names.js'
import { readShownTicket, readTickets, readTicketsMeta } from './tickets.js'
import { applyClaim, applyRelease, lockOn } from './locks.js'
import { holderOf } from './holder.js'
import { closeTicket } from './close.js'
import { closeLeftTickets } from './merged.js'
import { assignedAtWork } from './assigned.js'
import { withLinks } from './links.js'

/**
 * The command line over the package: the same operations OpenAgent calls, for an agent (and a
 * person) in a shell, in any clone of the repository. It answers as every OpenAgent command does
 * (`runCommandLine`); a refusal here is a rule saying no: the ticket is someone else's, there is
 * no such ticket.
 *
 * It reads and writes the project's data on this computer. One flag is a person's, never an agent's:
 * `--force` on `release` lifts whoever's claim, the answer to a dead agent. The package's own module
 * changes the tickets through this command, and reads them through its server part.
 */

export const USAGE = `usage: tickets <command>

${helpRows([
  ['list', 'every open ticket, as one JSON array, each with its page on the dashboard (url) and the words that link it on the git host (link)'],
  ['show <file>', 'one ticket: its text, its plan, who holds it, its page (url) and its link (link)'],
  ['meta', 'when the tickets last caught up with the issue tracker'],
  ['put <file>', 'write one file under tickets/ from stdin (a ticket, a plan, meta.json)'],
  ['close <file> [--pr <url>]', `close a ticket: it goes to ${TICKETS_DIR}/${CLOSED_DIR}/ with its plan, its lock lifted (not while someone else holds it); --pr: the pull request that closed it`],
  ['close-merged', 'close the tickets whose pull request merged while a session held them, once that session ended: { closed }; what the update-tickets check runs'],
  ['assigned', "the issues an agent at work is assigned to, as the project's plugins say: [{ issue, agents }], each agent a session of the project still at work; what the update-tickets check runs"],
  ['claim <file>', 'claim a ticket before planning or working it; names who claimed it before'],
  ['release <file> [--force]', `lift your own claim, which closes a ticket whose pull request merged meanwhile; --force lifts anyone's (a person's act)`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a git failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a session of the CLI sees. */
export interface CliIo {
  cwd: string
  /** Everything on standard input, for `put`. */
  stdin: () => Promise<string>
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner()): Promise<number> {
  return runCommandLine(argv, io, { program: 'tickets', usage: USAGE, commands: COMMANDS, failure: GIT_FAILED }, io, git)
}

const COMMANDS: Record<string, Command<[CliIo, GitRunner]>> = {
  async list(args, io, git) {
    parseCommandArgs(args, {}, 0)
    return withLinks(await readTickets(TICKETS_DIR, await commandReader(io.cwd, git)), io.cwd, git)
  },

  async meta(args, io, git) {
    parseCommandArgs(args, {}, 0)
    return readTicketsMeta(TICKETS_DIR, await commandReader(io.cwd, git))
  },

  async show(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const file = ticketArg(positionals[0]!)
    const shown = await readShownTicket(TICKETS_DIR, file, await commandReader(io.cwd, git))
    if (!shown) throw noTicket(file)
    const [ticket] = await withLinks([shown.ticket], io.cwd, git)
    return { ok: true, ...shown, ticket }
  },

  async put(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    // The bare filename, or the `tickets/<file>` path a queue entry links to, like every other command.
    const file = nameInTickets(positionals[0]!) ?? positionals[0]!
    if (!isPutFile(file))
      throw new Refused({ ok: false, reason: 'invalid-path', file }, `${file} is not a file under ${TICKETS_DIR}/ this command writes: a ticket, its .plan.md, or ${META_FILE}`)
    const content = await io.stdin()
    // Nothing came in: a file that was not found, or no input at all. Written, it would empty the ticket there is.
    if (content.trim() === '') throw new Refused({ ok: false, reason: 'no-text', file }, `${file} is read from stdin, and nothing came: it is left as it is`)
    await commandWrite(io.cwd, async dir => {
      await nodeDataFiles().write(join(dir, TICKETS_DIR, file), content)
    }, git)
    return { ok: true, file: `${TICKETS_DIR}/${file}` }
  },

  async close(args, io, git) {
    const { positionals, values } = parseCommandArgs(args, { pr: { type: 'string' } }, 1)
    const file = ticketArg(positionals[0]!)
    const pr = values.pr
    const holder = await identity(io.cwd, git)
    type CloseOutcome = { ok: true } | { ok: false; reason: 'no-ticket' } | { ok: false; reason: 'not-holder'; holder?: string }
    const outcome = await commandWrite(io.cwd, async (dir): Promise<CloseOutcome> => {
      const fs = nodeDataFiles()
      if (!(await holdsTicket(dir, file, fs))) return { ok: false, reason: 'no-ticket' }
      // Someone else's claim outranks the close: closing takes their lock with the ticket.
      const lock = await lockOn(dir, file, fs)
      if (lock && lock.holder !== holder) return { ok: false, reason: 'not-holder', ...(lock.holder === undefined ? {} : { holder: lock.holder }) }
      await closeTicket(dir, file, fs, pr === undefined ? {} : { pr: { url: pr } })
      return { ok: true }
    }, git)
    if (!outcome.ok) {
      if (outcome.reason === 'no-ticket') throw await notOpen(file, io, git)
      throw new Refused({ ...outcome, file }, `${TICKETS_DIR}/${file} is claimed by ${outcome.holder ?? 'someone else'}, not by you`)
    }
    return { ok: true, file: `${TICKETS_DIR}/${file}` }
  },

  async 'close-merged'(args, io, git) {
    parseCommandArgs(args, {}, 0)
    return { ok: true, closed: await closeLeftTickets(io.cwd, git) }
  },
  async assigned(args, io, git) {
    parseCommandArgs(args, {}, 0)
    // The plugins of the OpenAgent that started this command: none outside it.
    return await assignedAtWork(io.cwd, (await loadHandedDown()) ?? createPlugins([]), git)
  },

  async claim(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const file = ticketArg(positionals[0]!)
    const holder = await identity(io.cwd, git)
    // A claim to plan or to work: an existing plan is not in the way, only someone's lock is.
    const outcome = await commandWrite(io.cwd, async dir => {
      const fs = nodeDataFiles()
      return (await holdsTicket(dir, file, fs)) ? applyClaim(dir, file, holder, fs) : undefined
    }, git)
    if (!outcome) throw await notOpen(file, io, git)
    if (!outcome.ok) throw new Refused({ ok: false, reason: 'claimed', ...(outcome.holder === undefined ? {} : { holder: outcome.holder }), file }, `${TICKETS_DIR}/${file} is claimed by ${outcome.holder ?? 'someone else'}: pick another ticket`)
    return { ok: true, file: `${TICKETS_DIR}/${file}`, holder, earlier: outcome.earlier }
  },

  async release(args, io, git) {
    const { positionals, values } = parseCommandArgs(args, { force: { type: 'boolean' } }, 1)
    const file = ticketArg(positionals[0]!)
    // `--force` lifts whoever's claim, so it needs no identity of its own: a person's act, from
    // the dashboard, on a claim nobody answers to any more.
    const holder = values.force ? undefined : await identity(io.cwd, git)
    const { outcome, other } = await commandWrite(io.cwd, async dir => {
      const fs = nodeDataFiles()
      const outcome = await applyRelease(dir, file, holder, fs)
      // Whose claim stood in the way, for the refusal to name.
      return { outcome, other: outcome === 'not-holder' ? (await lockOn(dir, file, fs))?.holder : undefined }
    }, git)
    if (outcome === 'no-lock') throw new Refused({ ok: false, reason: 'no-lock', file }, `${TICKETS_DIR}/${file} is not claimed`)
    if (outcome === 'not-holder') throw new Refused({ ok: false, reason: 'not-holder', file, holder: other }, `${TICKETS_DIR}/${file} is claimed by ${other ?? 'someone else'}, not by you`)
    return { ok: true, file: `${TICKETS_DIR}/${file}`, ...(holder === undefined ? {} : { holder }), ...(outcome === 'closed' ? { closed: true } : {}) }
  },
}

/** Whether the project's data holds the ticket: whether its file reads. */
function holdsTicket(dir: string, file: string, fs: DataFiles): Promise<boolean> {
  return fs.read(join(dir, TICKETS_DIR, file)).then(() => true, () => false)
}

/** Who this command claims as; a checkout on no branch has no identity to claim with. */
async function identity(cwd: string, git: GitRunner): Promise<string> {
  const holder = await inRepo(() => holderOf(cwd, git))
  if (!holder.ok) throw new Refused({ ok: false, reason: holder.reason }, 'this checkout is on no branch, so there is nothing to claim as')
  return holder.holder
}

function noTicket(file: string): Refused {
  return new Refused({ ok: false, reason: 'no-ticket', file }, noTicketSaid(file))
}

/** Why a ticket that is not open is refused: it closed, or there is none. */
async function notOpen(file: string, { cwd }: CliIo, git: GitRunner): Promise<Refused> {
  if (!(await readShownTicket(TICKETS_DIR, file, await commandReader(cwd, git)))?.ticket.closed) return noTicket(file)
  return new Refused({ ok: false, reason: 'closed', file }, `${TICKETS_DIR}/${file} is closed already: its work is done, or not wanted`)
}

/** Whether `put` writes a file: a ticket, a ticket's plan, or the meta file — never a lock: claims go through `claim`. */
function isPutFile(file: string): boolean {
  const planned = ticketOfPlan(file)
  return isTicketFile(file) || (planned !== undefined && isTicketFile(planned)) || file === META_FILE
}

/** A ticket named by its bare filename, or by its `tickets/<file>` path. */
function ticketArg(arg: string): string {
  const file = nameInTickets(arg) ?? arg
  if (!isTicketFile(file)) throw new Refused({ ok: false, reason: 'invalid-path', file: arg }, `${arg} is not a ticket filename`)
  return file
}
