import { join } from 'node:path'
import { GIT_FAILED, Refused, UsageError, parseCommandArgs, runCommandLine, helpRows, helpText, commandReader, commandWrite, type Command } from '@openagt/command'
import { nodeDataFiles } from '@openagt/local-data'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import { QUEUE_FILE } from '../names.js'
import { appendQueueEntry, insertQueueEntry, parseQueueEntries, removeQueueEntry } from './queue.js'

/**
 * The command line over the package: the same operations OpenAgent calls, for an agent (and a
 * person) in a shell, in any clone of the repository. It answers as every OpenAgent command does
 * (`runCommandLine`); a refusal here is a rule saying no: there is no such entry.
 *
 * It reads and writes the project's data on this computer. The package's own module changes the
 * queue through this command, as an agent does, and reads it through its server part.
 */

export const USAGE = `usage: queue [command]

${helpRows([
  ['(no command)', `the queue's open entries, in order of work`],
  ['add <text> [--priority N]', 'put an entry on the queue, in its priority section'],
  ['done <text>', 'remove an entry from the queue'],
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
  return runCommandLine(argv, io, { program: 'queue', usage: USAGE, commands: COMMANDS, bare: list, failure: GIT_FAILED }, io, git)
}

/** The bare command: the open entries, in order of work. */
const list: Command<[CliIo, GitRunner]> = async (args, io, git) => {
  parseCommandArgs(args, {}, 0)
  return parseQueueEntries((await (await commandReader(io.cwd, git)).read(QUEUE_FILE)) ?? '')
}

const COMMANDS: Record<string, Command<[CliIo, GitRunner]>> = {
  async add(args, io, git) {
    const { positionals, values } = parseCommandArgs(args, { priority: { type: 'string' } }, 1)
    const entry = entryArg(positionals[0]!)
    if (!entry) throw new UsageError('the entry is empty')
    const priority = values.priority === undefined ? undefined : priorityArg(values.priority)
    await commandWrite(io.cwd, async dir => {
      const md = await queueIn(dir)
      await writeQueue(dir, priority === undefined ? appendQueueEntry(md, entry) : insertQueueEntry(md, entry, priority))
    }, git)
    return { ok: true, entry, ...(priority === undefined ? {} : { priority }) }
  },

  async done(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const entry = entryArg(positionals[0]!)
    const found = await commandWrite(io.cwd, async dir => {
      const md = await queueIn(dir)
      if (!parseQueueEntries(md).includes(entry)) return false
      await writeQueue(dir, removeQueueEntry(md, entry))
      return true
    }, git)
    if (!found) throw new Refused({ ok: false, reason: 'no-entry', entry }, `no open queue entry reads "${entry}"`)
    return { ok: true, entry }
  },
}

/** An entry as the queue keeps it, on one line: the words after a line's end would be in the file and in no entry. */
const entryArg = (text: string): string => text.trim().replace(/\s*\n\s*/g, ' ')

/** The queue file in the project's data; an absent one reads as an empty queue. */
async function queueIn(dir: string): Promise<string> {
  return nodeDataFiles().read(join(dir, QUEUE_FILE)).catch(() => '')
}

async function writeQueue(dir: string, md: string): Promise<void> {
  await nodeDataFiles().write(join(dir, QUEUE_FILE), md)
}

function priorityArg(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) > 10) throw new UsageError(`--priority takes 0 to 10, got ${value}`)
  return Number(value)
}
