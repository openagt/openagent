import { readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { UsageError, parseCommandArgs, type ParsedArgs } from '@openagt/command'
import { contextPickOf, LEAST_CONTEXT_CAP, type ContextPick } from '../session-options.js'
import type { SessionProject } from '../folder/branches-options.js'
import { isAgentImage, isFileName } from '@openagt/agent-driver'
import { byOf } from '../by.js'
import { NO_PUBLISH } from './records.js'
import { isPublish, PUBLISH_LEVELS, type Publish } from '../on-git-host.js'

/**
 * `agent-runner run`'s command line as it reads it, and what it refuses in it before it does
 * anything (#2758: a watcher spawned sessions with `--called-by` and no `--automation`, which every session
 * refused at once, and nothing said so but the session's stderr). Its own command reads it here, and
 * so does whoever spawns it ({@link spawnSession}): a line it would refuse is refused in the spawner,
 * before any process.
 */

/** The flags of `run`: what a session is asked, how its process is started, and what a resume continues it with. */
export const RUN_FLAGS = {
  id: { type: 'string' },
  model: { type: 'string' },
  effort: { type: 'string' },
  context: { type: 'string' },
  resume: { type: 'string' },
  answer: { type: 'string' },
  inbox: { type: 'boolean' },
  detach: { type: 'boolean' },
  mark: { type: 'boolean' },
  driver: { type: 'string' },
  publish: { type: 'string' },
  attach: { type: 'string' },
  task: { type: 'string' },
  item: { type: 'string', multiple: true },
  image: { type: 'string', multiple: true },
  file: { type: 'string', multiple: true },
  started: { type: 'string' },
  base: { type: 'string' },
  'pr-base': { type: 'string' },
  branch: { type: 'string' },
  'in-folder': { type: 'boolean' },
  for: { type: 'string' },
  automation: { type: 'string' },
  plugin: { type: 'string' },
  'called-by': { type: 'string' },
  scheduled: { type: 'boolean' },
  'by-agent': { type: 'boolean' },
  repos: { type: 'string' },
  projects: { type: 'string' },
} as const

/** `--projects`, a JSON list of the projects the session may bring in, each `{ "name", "dir" }`: refused as a usage error when it is not one. */
function projectsFlag(value: string): SessionProject[] {
  const list = ((): unknown => {
    try {
      return JSON.parse(value)
    } catch {
      return undefined
    }
  })()
  const projects = Array.isArray(list) ? list.filter((one): one is SessionProject => one && typeof one === 'object' && typeof one.name === 'string' && one.name.trim() !== '' && typeof one.dir === 'string' && isAbsolute(one.dir)) : []
  if (!Array.isArray(list) || projects.length !== list.length) throw new UsageError('--projects is a JSON list of projects, each { "name": <its name>, "dir": <its folder> }')
  return projects
}


/** A `run` command line read, its flags checked against each other: what the command goes on with. */
export interface RunLine {
  positionals: string[]
  values: ParsedArgs<typeof RUN_FLAGS>['values']
  publish?: Publish
  /** A resume takes the session's level away: from there on its prompts go as written. */
  noLevel: boolean
  calledBy?: string
  context?: ContextPick
  images: string[]
  files: string[]
  projects?: SessionProject[]
}

/**
 * Read `args`, the arguments of `run` (after the command's name), and refuse, as a usage error,
 * what no session takes whatever its computer: flags that do not go together, values no flag takes.
 * What depends on the computer (an agent provider, an image or a file kept, a repo, the environment) is the
 * command's to check.
 */
export function readRunLine(args: string[]): RunLine {
  const { positionals, values } = parseWithTexts(args, RUN_FLAGS, 0, 1)
  const publish = isPublish(values.publish) ? values.publish : undefined
  const noLevel = values.resume !== undefined && values.publish === NO_PUBLISH
  if (values.publish !== undefined && publish === undefined && !noLevel) throw new UsageError(`unknown publish level "${values.publish}"; the levels are ${PUBLISH_LEVELS.join(', ')}${values.resume !== undefined ? `, or ${NO_PUBLISH}` : ''}`)
  if (values.resume !== undefined) {
    if (values.driver !== undefined) throw new UsageError('--resume takes no --driver: a session continues on the agent provider its record names')
    if (values.id !== undefined) throw new UsageError('--resume takes no --id: a session continues under its own')
    if (values.attach !== undefined) throw new UsageError('--resume takes no --attach: a text is handed over with a session\'s first prompt only')
    if (values.task !== undefined) throw new UsageError('--resume takes no --task: a session is named as it first starts')
    if (values.item !== undefined) throw new UsageError('--resume takes no --item: a session is named as it first starts')
    if (values.started !== undefined) throw new UsageError('--resume takes no --started: a session continues from the start its record names')
    if (values.base !== undefined) throw new UsageError('--resume takes no --base: a session continues on its own branch')
    if (values['pr-base'] !== undefined) throw new UsageError('--resume takes no --pr-base: a session continues into the branch its record names')
    if (values.branch !== undefined) throw new UsageError('--resume takes no --branch: a session continues on its own branch')
    if (values['in-folder']) throw new UsageError('--resume takes no --in-folder: a session continues where its record says it works')
    if (values.for !== undefined) throw new UsageError('--resume takes no --for: a session continues for what its record names')
    if (values.projects !== undefined) throw new UsageError('--resume takes no --projects: a session goes on with the projects its record names')
    if (values.repos !== undefined && positionals[0] === undefined) throw new UsageError('--repos goes with a text on a resume: the repos come into the session with a message')
    if (positionals[0] === undefined && values.answer === undefined && !values.inbox) throw new UsageError('a text, --answer or --inbox is needed to resume a session')
    if (values.inbox && (positionals[0] !== undefined || values.answer !== undefined)) throw new UsageError('--inbox takes no text or --answer: the session goes on with what waits for it')
  }
  if (values.automation !== undefined && !values.automation.trim()) throw new UsageError("--automation names the automation that starts or resumes a session")
  if (values.plugin !== undefined && (values.resume === undefined || values.automation === undefined || !values.plugin.trim())) throw new UsageError('--plugin names, on a resume with --automation, the plugin whose skill gives the automation')
  const calledBy = values['called-by']?.trim()
  if (calledBy !== undefined && (values.automation === undefined || byOf({ login: calledBy }) === undefined)) throw new UsageError('--called-by names, with --automation, the username on the git host whose words called for the session')
  if (values.scheduled && (values.automation === undefined || calledBy !== undefined || values.resume !== undefined)) throw new UsageError('--scheduled says, with --automation and no --called-by, that nobody asked for a new session: the automation started it on its own')
  if (values['by-agent'] && (calledBy === undefined || values.resume !== undefined)) throw new UsageError("--by-agent says, with --called-by, that an agent's account, no person, called for a new session")
  const context = values.context !== undefined ? contextPickOf(values.context.trim()) : undefined
  if (values.context !== undefined && context === undefined) throw new UsageError(`--context is a number of tokens of at least ${LEAST_CONTEXT_CAP}, or full, not "${values.context}"`)
  if (values.branch !== undefined && values.base !== undefined) throw new UsageError('--branch takes no --base: the session works on a branch that exists')
  if (values['in-folder'] && (values.branch !== undefined || values.base !== undefined)) throw new UsageError("--in-folder takes no --branch or --base: the session is on the branch the project's folder has out")
  if (values['in-folder'] && publish !== undefined && publish !== 'commit') throw new UsageError('--in-folder takes no --publish past commit: publishing takes a branch of its own')
  if (values.branch !== undefined && !values.branch.trim()) throw new UsageError('--branch needs a branch name')
  if (values['pr-base'] !== undefined && !values['pr-base'].trim()) throw new UsageError('--pr-base needs a branch name')
  if (values.for !== undefined && !values.for.trim()) throw new UsageError('--for needs what the session is for')
  const images = values.image ?? []
  const notAnImage = images.find(name => !isAgentImage(name))
  if (notAnImage !== undefined) throw new UsageError(`--image names a PNG, JPEG, GIF or WebP image of the image store, like <sha256>.png: not ${JSON.stringify(notAnImage)}`)
  if (images.length > 0 && values.answer !== undefined) throw new UsageError('--answer takes no --image: images go with a text')
  const files = values.file ?? []
  const notAFile = files.find(name => !isFileName(name))
  if (notAFile !== undefined) throw new UsageError(`--file names a file of the file store, like <sha256>/report.pdf: not ${JSON.stringify(notAFile)}`)
  if (files.length > 0 && values.answer !== undefined) throw new UsageError('--answer takes no --file: files go with a text')
  if (values.attach !== undefined && !values.attach.trim()) throw new UsageError('--attach needs a text')
  if (values.task !== undefined && !values.task.trim()) throw new UsageError('--task needs a text')
  if (values.item?.some(item => !item.trim())) throw new UsageError('--item needs a text')
  if (values.task !== undefined && values.item !== undefined) throw new UsageError('--task takes no --item: a session is started for one task, or for the items its command works on')
  const projects = values.projects !== undefined ? projectsFlag(values.projects) : undefined
  if (values.started !== undefined && (values.id === undefined || Number.isNaN(Date.parse(values.started)))) throw new UsageError('--started is the time a session spawned with --id was asked for, like 2026-10-09T10:00:00.000Z')
  if (values.resume === undefined && positionals[0] === undefined) throw new UsageError('expected 1 argument(s), got 0')
  if (values.detach && values.id !== undefined) throw new UsageError('--detach takes no --id: the session\'s id is minted and answered')
  return { positionals, values, ...(publish !== undefined ? { publish } : {}), noLevel, ...(calledBy !== undefined ? { calledBy } : {}), ...(context !== undefined ? { context } : {}), images, files, ...(projects !== undefined ? { projects } : {}) }
}

type Options = Record<string, { type: 'string' | 'boolean' }>

/**
 * The arguments with every text made safe for the reader of options: a text may open with a dash
 * (`- fix the tests`, an answer that is a list), and a line of a project's hook file hands it
 * over as it was typed. An argument that is one of the command's own flags, alone or with `=` and
 * a value, is a flag; a flag that takes a text takes the next argument whole, whatever it opens
 * with, unless that is another of the command's flags, which leaves it with no text for the
 * reader to refuse. One word behind a dash that is no flag of the command (`--help`, a flag
 * misspelled) is left for the reader to refuse too: nobody's prompt is that. Everything else is a
 * text, handed over after `--`.
 */
export function withTextsApart(args: readonly string[], options: Options): string[] {
  const flags: string[] = []
  const texts: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--') {
      texts.push(...args.slice(i + 1))
      break
    }
    const option = ownFlag(arg, options)
    if (!option) (/^--?[A-Za-z][\w-]*$/.test(arg) ? flags : texts).push(arg)
    else if (option.type === 'string' && !arg.includes('=') && i + 1 < args.length && !ownFlag(args[i + 1]!, options)) flags.push(`${arg}=${args[++i]}`)
    else flags.push(arg)
  }
  return [...flags, '--', ...texts]
}

/** The command's own flag an argument is, alone (`--model`) or with `=` and a value; nothing for any other argument. */
function ownFlag(arg: string, options: Options): Options[string] | undefined {
  const name = /^--([a-z][a-z-]*)(=[\s\S]*)?$/.exec(arg)?.[1]
  return name !== undefined && Object.hasOwn(options, name) ? options[name] : undefined
}

/** The command's arguments read strictly, as {@link parseCommandArgs} reads them, each text set apart first by {@link withTextsApart}. */
export function parseWithTexts<O extends Options>(args: string[], options: O, min: number, max: number = min): ParsedArgs<O> {
  return parseCommandArgs(withTextsApart(args, options), options, min, max)
}

/** The longest line handed to a session's process as its arguments, in bytes: Linux takes no argument past 128 KiB, and a log pasted into a prompt is longer. */
const LINE_MOST = 100 * 1024

/** In place of a line longer than that: the file it is in follows. */
const LINE_FILE = '--line-file'

/** The arguments to start a session's process with, for it to have `args`: themselves, or the file they are written to when they are too long, which it takes away as it reads it ({@link givenLine}). */
export async function handedLine(args: string[], file: string): Promise<string[]> {
  if (args.reduce((bytes, arg) => bytes + Buffer.byteLength(arg), 0) <= LINE_MOST) return args
  await writeFile(file, JSON.stringify(args), { mode: 0o600 })
  return [LINE_FILE, file]
}

/** The arguments a process was started with, read from their file when they came in one. */
export async function givenLine(argv: string[]): Promise<string[]> {
  const [flag, file] = argv
  if (flag !== LINE_FILE || file === undefined) return argv
  const args = JSON.parse(await readFile(file, 'utf8')) as string[]
  await rm(file, { force: true })
  return args
}
