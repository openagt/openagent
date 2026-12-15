import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { frontMatter } from '@openagt/skills'
import type { DriverEvent, ListedServer, ListedSkill } from '@openagt/hooks'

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
    files: read,
    later: committed(later, cwd).filter(file => !read.includes(file)),
    servers,
    skills: skills.map(({ name, description, path }) => {
      const said = description ?? (path !== undefined ? descriptionIn(path) : undefined)
      return { name, ...(said !== undefined && said.trim() !== '' ? { description: said.trim() } : {}) }
    }),
    ...(system !== undefined && system !== '' ? { system } : {}),
  }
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

/** The description a `SKILL.md` gives its skill; none for one that cannot be read. */
function descriptionIn(path: string): string | undefined {
  const description = frontMatter(attempt(() => readFileSync(path, 'utf8')) ?? '')['description']
  return typeof description === 'string' ? description : undefined
}

function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}
