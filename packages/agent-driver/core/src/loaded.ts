import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { frontMatter } from '@openagt/skills'
import type { DriverEvent, ListedFile, ListedServer, ListedSkill } from '@openagt/hooks'

/** What an agent's program says it loaded for a conversation: its instruction files, its MCP servers, and its skills, each with its description or with the `SKILL.md` that says it. */
export interface Loaded {
  files: string[]
  servers: ListedServer[]
  skills: (ListedSkill & { path?: string })[]
}

/**
 * The `loaded` event of an agent working in `cwd`: `system` is what the caller put in its system prompt, and `later`
 * the instruction files its program reads only once the agent works where they apply, as globs of git's:
 * the project's, less the ones loaded already.
 */
export function loadedEvent({ files, servers, skills }: Loaded, { cwd, system, later }: { cwd: string; system?: string | undefined; later: readonly string[] }): Extract<DriverEvent, { type: 'loaded' }> {
  const read = files.map(file => readablePath(file, cwd))
  return {
    type: 'loaded',
    files: [...read.map(path => ({ path })), ...committed(later, cwd).flatMap(path => (read.includes(path) ? [] : readLater(path, cwd)))],
    // By name: a program names them as they start, in no order, and the log would keep each order as a change.
    servers: [...servers].sort((a, b) => a.name.localeCompare(b.name)),
    skills: skills.map(({ name, description, path }) => {
      const said = description ?? (path !== undefined ? descriptionIn(path) : undefined)
      return { name, ...(said !== undefined && said.trim() !== '' ? { description: said.trim() } : {}) }
    }),
    ...(system !== undefined && system !== '' ? { system } : {}),
  }
}

/** `servers`, each with the instructions of it the agent read, as `said` has them by its name. */
export function withInstructions(servers: readonly ListedServer[], said: (name: string) => string | undefined): ListedServer[] {
  return servers.map(server => {
    const instructions = said(server.name)?.trim()
    return { ...server, ...(instructions !== undefined && instructions !== '' ? { instructions } : {}) }
  })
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

/** The description a `SKILL.md` gives its skill; none for one that cannot be read. */
function descriptionIn(path: string): string | undefined {
  const description = frontMatterOf(path)['description']
  return typeof description === 'string' ? description : undefined
}

/** The front matter of a Markdown file; empty for one that cannot be read. */
function frontMatterOf(path: string): Record<string, unknown> {
  return frontMatter(attempt(() => readFileSync(path, 'utf8')) ?? '')
}

function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}
