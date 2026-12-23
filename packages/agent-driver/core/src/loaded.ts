import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { frontMatter } from '@openagt/skills'
import type { DriverEvent, ListedFile, ListedServer, ListedSkill } from '@openagt/hooks'
import { keepSkillFile } from './skill-files.js'

/** What an agent's program says it loaded for a conversation: its instruction files, its MCP servers, and its skills, each with its description or with the `SKILL.md` that says it. */
export interface Loaded {
  files: string[]
  servers: ListedServer[]
  skills: (ListedSkill & { path?: string })[]
}

/** What an agent's program loaded, as its driver says it. */
export type LoadedEvent = Extract<DriverEvent, { type: 'loaded' }>

/**
 * Makes the `loaded` events of one process of an agent working in `cwd`: `system` is what the caller put in its system
 * prompt, and `later` the instruction files its program reads only once the agent works where they apply, as globs of
 * git's: the project's, less the ones loaded already. A file's text, a `SKILL.md`'s too, is the one it had at the process's
 * first event: its program read it as it started, and what the agent writes there since is for the next process. A
 * `SKILL.md`'s is kept on this computer (`skill-files.ts`), and the event only names it.
 */
export function loadedEvents({ cwd, system, later }: { cwd: string; system?: string | undefined; later: readonly string[] }): (loaded: Loaded) => LoadedEvent {
  const texts = new Map<string, string | undefined>()
  const textAt = (path: string): string | undefined => {
    if (!texts.has(path)) texts.set(path, textOf(path))
    const text = texts.get(path)
    return text !== undefined && text.trim() !== '' ? text : undefined
  }
  const withText = (file: ListedFile, at: string): ListedFile => {
    const text = textAt(at)
    return text !== undefined ? { ...file, text } : file
  }
  return ({ files, servers, skills }) => {
    const read = files.map(file => withText({ path: readablePath(file, cwd) }, file))
    const readPaths = new Set(read.map(file => file.path))
    return {
      type: 'loaded',
      files: [...read, ...committed(later, cwd).flatMap(path => (readPaths.has(path) ? [] : readLater(path, cwd).map(file => withText(file, join(cwd, path)))))],
      // By name: a person looks for a server or a skill by its name, and a program names its servers as they start, in no
      // order, which the log would keep as a change.
      servers: [...servers].sort(byName),
      skills: skills
        .map(({ name, description, path }) => {
          const text = path !== undefined ? textAt(path) : undefined
          const said = description ?? (text !== undefined ? descriptionIn(text) : undefined)
          const file = text !== undefined ? attempt(() => keepSkillFile(text)) : undefined
          return { name, ...(said !== undefined && said.trim() !== '' ? { description: said.trim() } : {}), ...(file !== undefined ? { file } : {}) }
        })
        .sort(byName),
      ...(system !== undefined && system !== '' ? { system } : {}),
    }
  }
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)

/** `servers`, each with the instructions of it the agent read, as `said` has them by its name. */
export function withInstructions(servers: readonly ListedServer[], said: (name: string) => string | undefined): ListedServer[] {
  return servers.map(server => {
    const instructions = said(server.name)?.trim()
    return { ...server, ...(instructions !== undefined && instructions !== '' ? { instructions } : {}) }
  })
}

/**
 * `now`, with the texts it lacks and `was` has: a server's instructions, which the agent's program has only once the
 * server connected, some way into each turn, and a file's text, a skill's description or its `SKILL.md`, which could not be
 * read just then.
 * A text not there is one not read yet, never one that went. A server that gives the agent nothing (`without`) has none.
 */
export function withKnownTexts(now: LoadedEvent, was: LoadedEvent): LoadedEvent {
  const instructions = new Map(was.servers.map(server => [server.name, server.instructions]))
  const skills = new Map(was.skills.map(skill => [skill.name, skill]))
  const texts = new Map(was.files.map(file => [file.path, file.text]))
  return {
    ...now,
    files: now.files.map(file => {
      const known = file.text ?? texts.get(file.path)
      return known !== undefined ? { ...file, text: known } : file
    }),
    servers: now.servers.map(server => {
      const known = server.without === undefined ? (server.instructions ?? instructions.get(server.name)) : undefined
      return known !== undefined ? { ...server, instructions: known } : server
    }),
    skills: now.skills.map(({ name, description = skills.get(name)?.description, file = skills.get(name)?.file }) => ({
      name,
      ...(description !== undefined ? { description } : {}),
      ...(file !== undefined ? { file } : {}),
    })),
  }
}

/**
 * The lines with `word` in the file a coding agent's program keeps a conversation in (JSON, one object a line). Its
 * format is the program's own, and may change: a reader takes what it knows, and none of a file that cannot be read.
 */
export function conversationLines(path: string, word: string): Record<string, unknown>[] {
  const lines = (attempt(() => readFileSync(path, 'utf8')) ?? '').split('\n').filter(line => line.includes(word))
  return lines.flatMap(line => attempt(() => [JSON.parse(line) as Record<string, unknown>]) ?? [])
}

/** A file's path as a person reads it: from the folder the agent works in, else the file it links to, from their home (`~/.claude/CLAUDE.md`). */
function readablePath(path: string, cwd: string): string {
  const under = (folder: string, file: string): string | undefined => {
    const rest = relative(folder, file)
    return rest === '' || rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest) ? undefined : rest
  }
  const here = under(cwd, path)
  if (here !== undefined) return here
  const real = attempt(() => realpathSync(path)) ?? path
  const home = under(attempt(() => realpathSync(homedir())) ?? homedir(), real)
  return home !== undefined ? join('~', home) : real
}

/** The files git keeps under `cwd` that match `globs`, by their paths from there; none outside a repository. */
function committed(globs: readonly string[], cwd: string): string[] {
  const listed = attempt(() => execFileSync('git', ['ls-files', '-z', '--', ...globs.map(glob => `:(glob)${glob}`)], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }))
  return (listed ?? '').split('\0').filter(Boolean)
}

/**
 * A file the agent reads only once it works where it applies: in the folder it is in, or its `.claude` is; a rule of the
 * project's whole (`.claude/rules`), on what its front matter's `paths` match. One for the whole project that its program
 * did not read is none of the agent's.
 */
function readLater(path: string, cwd: string): ListedFile[] {
  const folder = dirname(path).replace(/(^|\/)\.claude(\/rules(\/.*)?)?$/, '')
  if (folder !== '' && folder !== '.') return [{ path, only: [`${folder}/`] }]
  const only = [frontMatterOf(join(cwd, path))['paths']].flat().filter(glob => typeof glob === 'string')
  return only.length > 0 ? [{ path, only }] : []
}

/** The description a `SKILL.md`, `text`, gives its skill. */
function descriptionIn(text: string): string | undefined {
  const description = frontMatter(text)['description']
  return typeof description === 'string' ? description : undefined
}

/** The front matter of a Markdown file; empty for one that cannot be read. */
function frontMatterOf(path: string): Record<string, unknown> {
  return frontMatter(textOf(path) ?? '')
}

/** What a file says; undefined for one that cannot be read. */
function textOf(path: string): string | undefined {
  return attempt(() => readFileSync(path, 'utf8'))
}

function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}
