import { projectRoot, SESSION_ID_ENV } from '@openagt/sessions/folder'
import { nodeGhRunner, workingGh, type GhRunner } from '@openagt/github'
import { callerFromEnv } from '@openagt/team'
import { dataScopeAt, dataDir } from '@openagt/local-data'
import { checkoutRoot, nodeGitRunner, type GitRunner } from '@openagt/git'
import { Refused, UsageError, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, FAILED, commandWrite, type Command } from '@openagt/command'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import { projectId } from '@openagt/plugins'
import { withBridge } from './bridge.js'
import { boardsByHand, readByHand } from './byhand.js'
import { changeComment, readComments } from './comments.js'
import { choicesOf, DESIGN_FILE, DesignError, designFileAt, designFolderAt, designJson, MAX_BOARD_BYTES, pickedOption, type Board, type Design } from './design.js'
import { describeInRequest, type PictureOf, type RequestNote } from './pr.js'
import { notePut } from './puts.js'
import { shootBoard } from './picture.js'
import { isThere, readDesign, readDesignFile, readDesigns } from './read.js'
import { asksOf, owed } from './thread.js'
import { isKept, keepBoards, keptIn } from './undo.js'
import { completeDesign, designIn, markBuilt, pickBoard, writeDesignFile } from './write.js'

/**
 * The command line over the project's designs: what an agent writes a design with, and reads it
 * back with. The designs are kept in the project's data on this computer, never in the repository:
 * everyone on this OpenAgent sees them as they are written, from whichever checkout of the project.
 */

export const USAGE = `usage: designs <command>

${helpRows([
  ['list', "every design of the project, newest first, as one JSON array"],
  ['show <folder>', 'one design: its design.json as read, and the boards written so far'],
  ['put <folder>/<file>', `write one file of a design from stdin: ${DESIGN_FILE}, or a board's HTML`],
  ['pick <folder> <option>', 'say which option was picked: its board\'s file or its id, or its short name ("D")'],
  ['get <folder> [<board>]', "the boards as they are now, with what people changed in them by hand: HTML files in your scratch folder, to change and put again"],
  ['look <folder> [<board>] [--state <s>] [--width <px>]', "draw the boards as they were put, each at its size (a page board at --width, 1280 unsaid), in its state: PNG files in your scratch folder, to look at"],
  ['comments <folder>', "the design's comments, each with its thread, and whether it is owed an answer"],
  ['answer <folder> <comment>', "answer in a comment's thread, from stdin, once you changed what it asks: the boards you changed since are named with it"],
  ['built <folder> <pr-url>', "say the design is built, by the pull request at that address: its body links to the design, with a picture of the board picked"],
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

/** What the CLI reaches beyond the disk; production takes the defaults. */
export interface CliDeps {
  git?: GitRunner
  /** `gh` as the account the command works as, for `built`. */
  gh?: () => Promise<GhRunner>
  /** A board's picture, for `built`. */
  picture?: PictureOf
  /** How `look` draws a board. */
  look?: typeof shootBoard
}

interface Ctx {
  io: CliIo
  env: NodeJS.ProcessEnv
  git: GitRunner
  deps: CliDeps
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const ctx: Ctx = { io, env: io.env ?? process.env, git: deps.git ?? nodeGitRunner(), deps }
  return runCommandLine(argv, io, { program: 'designs', usage: USAGE, commands: COMMANDS, failure: FAILED }, ctx, ctx.git)
}

const COMMANDS: Record<string, Command<[Ctx, GitRunner]>> = {
  async list(args, ctx) {
    parseCommandArgs(args, {}, 0)
    return readDesigns(await dataOf(ctx))
  },

  async show(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const folder = folderArg(positionals[0]!)
    const read = await readDesign(await dataOf(ctx), folder)
    if (!isThere(read)) throw new Refused({ ok: false, reason: 'no-design', folder }, `${folder} is no design of this project`)
    return { ok: true, ...read }
  },

  async put(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const named = designFileAt(positionals[0]!)
    if (!named) throw new Refused({ ok: false, reason: 'invalid-path', path: positionals[0] }, `${positionals[0]} is no design file: <yyyy-mm-dd>_<slug>/${DESIGN_FILE}, or a board's <name>.html beside it`)
    const content = await ctx.io.stdin()
    const path = `${named.folder}/${named.file}`
    // Nothing came in: a file that was not found, or no input at all. Written, it would empty the board there is.
    if (content.trim() === '') throw new Refused({ ok: false, reason: 'no-text', path }, `${path} is read from stdin, and nothing came: it is left as it is`)
    const session = ctx.env[SESSION_ID_ENV]?.trim() || undefined
    // A session's put is noted with its file: its chat draws the design's card by it.
    const put = async (data: string, text: string): Promise<void> => {
      await writeDesignFile(data, named.folder, named.file, text)
      if (session !== undefined) await notePut(data, named.folder, named.file, session)
    }
    if (named.file !== DESIGN_FILE) {
      if (Buffer.byteLength(content) > MAX_BOARD_BYTES) throw new Refused({ ok: false, reason: 'too-big', path }, `a board weighs ${MAX_BOARD_BYTES / 1024 / 1024} MB at most: put its pictures in it as SVG, small`)
      // A board a person changed by hand is not written over from the copy the agent has, which is without their changes.
      const written = await write(ctx, async data => ((await boardsByHand(data, named.folder)).includes(named.file) ? false : (await put(data, content), true)))
      if (!written) throw new Refused({ ok: false, reason: 'changed-by-hand', path }, `${path} was changed since you wrote it, by hand or by an undo: \`designs get ${named.folder} ${named.file}\` gives it as it is now. Make your change in that file, then put it.`)
      return { ok: true, file: path }
    }
    // Nor is the list of boards, where a person renamed, copied or deleted one, or a page.
    if ((await boardsByHand(await dataOf(ctx), named.folder)).includes(DESIGN_FILE)) throw new Refused({ ok: false, reason: 'changed-by-hand', path }, `${path} was changed since you wrote it: a board or a page was renamed, copied or deleted by hand. \`designs get ${named.folder}\` gives it as it is now, with the boards. Make your change in that file, then put it.`)
    let said: unknown
    try {
      said = JSON.parse(content)
    } catch (err) {
      throw invalid(path, new DesignError(`design.json is no JSON: ${err instanceof Error ? err.message : String(err)}`))
    }
    const caller = callerFromEnv(ctx.env)
    // The person's own name, not the session's: a session commits as its git account, set for its process alone.
    const asked = caller?.login ?? ((await ctx.git(['config', '--global', 'user.name'], ctx.io.cwd).catch(() => '')).trim() || undefined)
    const design = await designWrite(ctx, path, async data => {
      const next = completeDesign(said, await designIn(data, named.folder).catch(() => undefined), {
        ...(session !== undefined ? { session } : {}),
        ...(asked !== undefined ? { asked } : {}),
        now: new Date().toISOString(),
      })
      await put(data, designJson(next))
      return next
    })
    return { ok: true, file: path, design }
  },

  async pick(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const folder = folderArg(positionals[0]!)
    const design = await designWrite(ctx, folder, data => pickBoard(data, folder, positionals[1]!))
    return { ok: true, folder, design }
  },

  async get(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 1, 2)
    const folder = folderArg(positionals[0]!)
    const { design, boards } = await boardsAsked(await dataOf(ctx), folder, positionals[1])
    const out = await mkdtemp(join(ctx.env['TMPDIR'] || tmpdir(), `designs-get-${folder}-`))
    // Read and taken off the list of those changed by hand in one go: a change by hand meanwhile is on the list again.
    const got = await write(ctx, async data => {
      const byHand = await boardsByHand(data, folder)
      const read = []
      for (const board of boards) {
        const html = await readDesignFile(data, folder, board.file)
        if (html === undefined) {
          read.push({ board: board.file, error: 'not written yet' })
          continue
        }
        const file = join(out, board.file)
        await writeFile(file, html)
        read.push({ board: board.file, file, ...(byHand.includes(board.file) ? { byHand: true } : {}) })
      }
      // Asked for all of it, the design comes with its boards: its `design.json` as it is now, a person having renamed, copied or deleted one.
      const whole = positionals[1] === undefined
      const json = whole ? await readDesignFile(data, folder, DESIGN_FILE) : undefined
      if (json !== undefined) await writeFile(join(out, DESIGN_FILE), json)
      await readByHand(data, folder, [...boards.map(board => board.file), ...(whole ? [DESIGN_FILE] : [])])
      return { boards: read, ...(json !== undefined ? { design: { file: join(out, DESIGN_FILE), ...(byHand.includes(DESIGN_FILE) ? { byHand: true as const } : {}) } } : {}) }
    })
    return { ok: true, folder, title: design.title, ...got }
  },

  async look(args, ctx) {
    const { values, positionals } = parseCommandArgs(args, { state: { type: 'string' }, width: { type: 'string' } }, 1, 2)
    const folder = folderArg(positionals[0]!)
    const data = await dataOf(ctx)
    const { design, boards } = await boardsAsked(data, folder, positionals[1])
    const width = values.width !== undefined ? Number(values.width) : undefined
    if (width !== undefined && !(width >= 200 && width <= 4000)) throw new UsageError('--width is a width in pixels, 200 to 4000')
    const out = await mkdtemp(join(ctx.env['TMPDIR'] || tmpdir(), `designs-look-${folder}-`))
    const drawn = []
    for (const board of boards) {
      const html = await readDesignFile(data, folder, board.file)
      if (html === undefined) {
        drawn.push({ board: board.file, error: 'not written yet' })
        continue
      }
      const state = values.state ?? pickedState(design, board.file)
      const size = board.page ? { w: width ?? 1280, h: board.h } : board
      const file = join(out, board.file.replace(/\.html$/, '.png'))
      await writeFile(file, await (ctx.deps.look ?? shootBoard)(withBridge(html, state), size, ctx.env))
      drawn.push({ board: board.file, picture: file, ...(state !== undefined ? { state } : {}) })
    }
    return { ok: true, folder, drawn }
  },

  async comments(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const folder = folderArg(positionals[0]!)
    const data = await dataOf(ctx)
    if (!(await designIn(data, folder).catch(() => undefined))) throw new Refused({ ok: false, reason: 'no-design', folder }, `${folder} is no design of this project, or its design.json is wrong: designs show ${folder}`)
    return { ok: true, folder, comments: (await readComments(data, folder)).map(comment => ({ ...comment, owed: owed(comment) })) }
  },

  async answer(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const folder = folderArg(positionals[0]!)
    const text = plainText((await ctx.io.stdin()).trim())
    if (text === '') throw new Refused({ ok: false, reason: 'no-text' }, 'the answer is read from stdin: say what you changed')
    const session = ctx.env[SESSION_ID_ENV]?.trim() || undefined
    const comment = await write(ctx, async data => {
      const read = await readDesign(data, folder)
      const answered = await changeComment(data, folder, positionals[1]!, comment => {
        // The boards written since the person last spoke in the thread: what the agent changed for it.
        const asked = Date.parse(comment.replies.filter(reply => !reply.agent).at(-1)?.at ?? comment.made)
        const changed = Object.entries(read.written).filter(([, stamp]) => Number(stamp.split(':')[0]) > asked).map(([file]) => file)
        return { ...comment, replies: [...comment.replies, { by: { name: 'Agent', ...(session !== undefined ? { session } : {}) }, at: new Date().toISOString(), text, agent: true as const, ...(changed.length > 0 ? { changed } : {}) }] }
      }).catch(err => (err instanceof DesignError ? err : Promise.reject(err)))
      // The boards as the answer leaves them, beside those kept before its ask: what its Undo takes out.
      const kept = answered instanceof DesignError ? undefined : asksOf(answered).at(-1)?.kept
      if (isKept(kept)) await keepBoards(data, folder, keptIn(kept, 'after'))
      return answered
    })
    if (comment instanceof DesignError) throw new Refused({ ok: false, reason: 'no-comment', folder, comment: positionals[1] }, comment.message)
    return { ok: true, folder, comment }
  },

  async built(args, ctx) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const folder = folderArg(positionals[0]!)
    const pr = positionals[1]!
    const design = await designWrite(ctx, folder, data => markBuilt(data, folder, pr))
    const data = await dataOf(ctx)
    const request: RequestNote = await describeInRequest({
      pr,
      design,
      link: await designLink(ctx, folder),
      gh: ctx.deps.gh ?? (() => workingGh({ gh: nodeGhRunner(), cwd: ctx.io.cwd, env: ctx.env })),
      picture: ctx.deps.picture ?? (board => readDesignFile(data, folder, board.file).then(html => (html === undefined ? Promise.reject(new Error(`${board.file} is not written`)) : shootBoard(withBridge(html, pickedOption(design)?.state), board, ctx.env)))),
    })
    return { ok: true, folder, design, request }
  },
}

/** An answer as a thread shows it, plain: without the marks of bold, italics and code it would show as they are typed. */
export const plainText = (text: string): string => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`\n]+)`/g, '$1')

/** The project's data, from anywhere in the repository; outside one, the not-a-repo refusal. */
async function dataOf({ io, git }: Ctx): Promise<string> {
  await inRepo(() => checkoutRoot(io.cwd, git))
  return dataDir(await dataScopeAt(io.cwd, git))
}

/** One write of the project's data, one at a time per project; outside a repository, the not-a-repo refusal. */
function write<T>({ io, git }: Ctx, op: (data: string) => Promise<T>): Promise<T> {
  return commandWrite(io.cwd, op, git)
}

/** A write that changes a design, a design that is wrong said as a refusal naming `path`. */
async function designWrite(ctx: Ctx, path: string, op: (data: string) => Promise<Design>): Promise<Design> {
  const outcome = await write(ctx, data => op(data).catch(err => (err instanceof DesignError ? err : Promise.reject(err))))
  if (outcome instanceof DesignError) throw invalid(path, outcome)
  return outcome
}

/** A design and the boards of it a command is asked for: the one named, by its file or its file's name, else all of them. */
async function boardsAsked(data: string, folder: string, named: string | undefined): Promise<{ design: Design; boards: Board[] }> {
  const design = await designIn(data, folder).catch(() => undefined)
  if (!design) throw new Refused({ ok: false, reason: 'no-design', folder }, `${folder} is no design of this project, or its design.json is wrong: designs show ${folder}`)
  const boards = named === undefined ? design.boards : design.boards.filter(board => [board.file, board.file.replace(/\.html$/, '')].includes(named))
  // Asked for all of them, a design may have none yet: a person started it, or deleted the page they were on.
  if (named !== undefined && boards.length === 0) throw new Refused({ ok: false, reason: 'no-board', board: named }, `${named} is none of the boards of ${folder}: ${design.boards.map(board => board.file).join(', ') || 'it has none yet'}`)
  return { design, boards }
}

const invalid = (path: string, err: DesignError) => new Refused({ ok: false, reason: 'invalid-design', path, error: err.message }, `${path}: ${err.message}`)

/** A design's folder, named bare: `<yyyy-mm-dd>_<slug>`. */
function folderArg(arg: string): string {
  const folder = designFolderAt(arg)
  if (folder === undefined) throw new Refused({ ok: false, reason: 'invalid-path', folder: arg }, `${arg} is no design's folder: <yyyy-mm-dd>_<slug>`)
  return folder
}

/** Where the team opens design `folder` on the dashboard, at the address people reach it at; none out of a project. */
async function designLink({ io, env, git }: Ctx, folder: string): Promise<string | undefined> {
  const root = await projectRoot(io.cwd, git).catch(() => undefined)
  if (root === undefined) return undefined
  // The project by its address on the dashboard: its folder's name, as its id writes it.
  return `${await dashboardUrl(env)}/${encodeURIComponent(projectId(root).replace(/-[^-]+$/, ''))}/designs/${folder}`
}

/** The state a board is drawn in when none is asked: the picked option's, when it is on that board, else its first option's. */
function pickedState(design: Design, file: string): string | undefined {
  const picked = pickedOption(design)
  if (picked?.board === file) return picked.state
  return choicesOf(design).find(option => option.board === file)?.state
}
