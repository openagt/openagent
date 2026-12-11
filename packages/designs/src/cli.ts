import { checkoutRoot, nodeGitRunner } from '@openagt/git-branches'
import { AGENT_ID_ENV, callerFromEnv, type GitRunner } from '@openagt/hooks'
import { Refused, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, FAILED, type Command } from '@openagt/hooks/command'
import { DESIGN_FILE, DESIGNS_DIR, DesignError, designFileAt, designFolderAt, designJson, MAX_BOARD_BYTES } from './design.js'
import { diskFiles, readDesign, readDesigns } from './read.js'
import { completeDesign, designIn, markBuilt, pickBoard, writeDesignFile } from './write.js'

/**
 * The command line over the designs of the checkout it runs in: what an agent writes a design
 * with, and reads it back with. The designs are files of the repository (`designs/<folder>/`), so
 * they go with the branch they are written on, and the whole team sees them once it is merged.
 */

export const USAGE = `usage: designs <command>

${helpRows([
  ['list', `every design of this checkout's ${DESIGNS_DIR}/, newest first, as one JSON array`],
  ['show <folder>', 'one design: its design.json as read, and the boards written so far'],
  ['put <folder>/<file>', `write one file of a design from stdin: ${DESIGN_FILE}, or a board's HTML`],
  ['pick <folder> <board>', 'say which board was picked: its file, or its short name ("D")'],
  ['built <folder> <pr-url>', 'say the design is built, by the pull request at that address'],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a run of the CLI sees. */
export interface CliIo {
  cwd: string
  /** Everything on standard input, for `put`. */
  stdin: () => Promise<string>
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** The environment it runs in: who asked for the work, and the session writing. */
  env?: NodeJS.ProcessEnv
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner()): Promise<number> {
  return runCommandLine(argv, io, { program: 'designs', usage: USAGE, commands: COMMANDS, failure: FAILED }, io, git)
}

const COMMANDS: Record<string, Command<[CliIo, GitRunner]>> = {
  async list(args, io, git) {
    parseCommandArgs(args, {}, 0)
    return readDesigns(diskFiles(await rootOf(io, git)))
  },

  async show(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const folder = folderArg(positionals[0]!)
    const read = await readDesign(diskFiles(await rootOf(io, git)), folder)
    if (!read.design && Object.keys(read.written).length === 0) throw new Refused({ ok: false, reason: 'no-design', folder }, `${DESIGNS_DIR}/${folder} is no design of this checkout`)
    return { ok: true, ...read }
  },

  async put(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const named = designFileAt(positionals[0]!)
    if (!named)
      throw new Refused(
        { ok: false, reason: 'invalid-path', path: positionals[0] },
        `${positionals[0]} is no design file: ${DESIGNS_DIR}/<yyyy-mm-dd>_<slug>/${DESIGN_FILE}, or a board's <name>.html beside it`,
      )
    const root = await rootOf(io, git)
    const content = await io.stdin()
    const path = `${DESIGNS_DIR}/${named.folder}/${named.file}`
    if (named.file !== DESIGN_FILE) {
      if (Buffer.byteLength(content) > MAX_BOARD_BYTES) throw new Refused({ ok: false, reason: 'too-big', path }, `a board weighs ${MAX_BOARD_BYTES / 1024 / 1024} MB at most: put its pictures in it as SVG, small`)
      await writeDesignFile(root, named.folder, named.file, content)
      return { ok: true, file: path }
    }
    const env = io.env ?? process.env
    const design = await refusing(path, async () => {
      let put: unknown
      try {
        put = JSON.parse(content)
      } catch (err) {
        throw new DesignError(`design.json is no JSON: ${err instanceof Error ? err.message : String(err)}`)
      }
      const caller = callerFromEnv(env)
      const session = env[AGENT_ID_ENV]?.trim() || undefined
      // The person's own name, not the run's: a run commits as its git account, set for its process alone.
      const asked = caller?.login ?? ((await git(['config', '--global', 'user.name'], root).catch(() => '')).trim() || undefined)
      return completeDesign(put, await designIn(root, named.folder).catch(() => undefined), {
        ...(session !== undefined ? { session } : {}),
        ...(asked !== undefined ? { asked } : {}),
        now: new Date().toISOString(),
      })
    })
    await writeDesignFile(root, named.folder, DESIGN_FILE, designJson(design))
    return { ok: true, file: path, design }
  },

  async pick(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const folder = folderArg(positionals[0]!)
    const root = await rootOf(io, git)
    const design = await refusing(`${DESIGNS_DIR}/${folder}`, () => pickBoard(root, folder, positionals[1]!))
    return { ok: true, folder, design }
  },

  async built(args, io, git) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const folder = folderArg(positionals[0]!)
    const root = await rootOf(io, git)
    const design = await refusing(`${DESIGNS_DIR}/${folder}`, () => markBuilt(root, folder, positionals[1]!))
    return { ok: true, folder, design }
  },
}

/** The checkout the command runs in, from anywhere in it; outside one, the not-a-repo refusal. */
function rootOf(io: CliIo, git: GitRunner): Promise<string> {
  return inRepo(() => checkoutRoot(io.cwd, git))
}

/** A design's folder, named bare or as its `designs/<folder>` path. */
function folderArg(arg: string): string {
  const folder = designFolderAt(arg)
  if (folder === undefined) throw new Refused({ ok: false, reason: 'invalid-path', folder: arg }, `${arg} is no design's folder: ${DESIGNS_DIR}/<yyyy-mm-dd>_<slug>`)
  return folder
}

/** What `op` answers, a design that is wrong said as a refusal naming `path`. */
async function refusing<T>(path: string, op: () => Promise<T>): Promise<T> {
  try {
    return await op()
  } catch (err) {
    if (err instanceof DesignError) throw new Refused({ ok: false, reason: 'invalid-design', path, error: err.message }, `${path}: ${err.message}`)
    throw err
  }
}
