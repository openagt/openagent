import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { DriverEvent, GivenItem } from '@openagt/hooks'
import { keepSkillFile } from './skill-files.js'

/** What an agent's program says it loaded for a conversation: its instruction files, its MCP servers, and its skills, each with its description or with the `SKILL.md` that says it. */
export interface Loaded {
  files: string[]
  servers: LoadedServer[]
  skills: { name: string; description?: string; path?: string }[]
}

/**
 * An MCP server an agent's program has: its name; why it gives the agent no tools, when it does not: it needs the
 * person's login, or it failed to connect; and what the agent always reads of the server's own `instructions`, when it
 * has some and the program keeps them.
 */
export interface LoadedServer {
  name: string
  without?: 'login' | 'connection'
  instructions?: string
}

/** Why a server gives the agent no tools, in words. */
const WITHOUT = { login: 'not connected: it needs a login', connection: 'it failed to connect' }

/** What an agent's program loaded, as its driver says it. */
export type LoadedEvent = Extract<DriverEvent, { type: 'loaded' }>

/**
 * Makes the `loaded` events of one process of an agent working in `cwd`: `system` is what the caller put in its system
 * prompt, and `later` the instruction files its program reads only once the agent works where they apply, as globs of
 * git's: the project's, less the ones loaded already. A file's text, a `SKILL.md`'s too, is the one it had at the process's
 * first event: its program read it as it started, and what the agent writes there since is for the next process. A
 * `SKILL.md`'s is kept on this computer (`skill-files.ts`), and the event only names it. Every group is said, an empty one too.
 */
export function loadedEvents({ cwd, system, later }: { cwd: string; system?: string | undefined; later: readonly string[] }): (loaded: Loaded) => LoadedEvent {
  const texts = new Map<string, string | undefined>()
  const textAt = (path: string): string | undefined => {
    if (!texts.has(path)) texts.set(path, textOf(path))
    const text = texts.get(path)
    return text !== undefined && text.trim() !== '' ? text : undefined
  }
  const fileAt = (name: string, at: string, note: string): GivenItem => {
    const text = textAt(at)
    return { name, note, ...(text !== undefined ? { text } : {}) }
  }
  return ({ files, servers, skills }) => {
    const read = files.map(file => fileAt(readablePath(file, cwd), file, 'agent always reads it'))
    const readPaths = new Set(read.map(file => file.name))
    const unread = committed(later, cwd).filter(path => !readPaths.has(path))
    return {
      type: 'loaded',
      given: [
        { label: 'Files', items: [...read, ...unread.flatMap(path => readLater(path, cwd).map(note => fileAt(path, join(cwd, path), note)))] },
        {
          label: 'MCP servers',
          ...(servers.some(server => server.instructions !== undefined) ? { note: 'agent always reads the following MCP descriptions' } : {}),
          // By name: a person looks for a server or a skill by its name, and a program names its servers as they start, in no
          // order, which the log would keep as a change.
          items: servers
            .map(({ name, without, instructions }) => ({ name, ...(without !== undefined ? { note: WITHOUT[without] } : {}), ...(instructions !== undefined ? { text: instructions } : {}) }))
            .sort(byName),
        },
        {
          label: 'Skills',
          note: 'agent always reads the following skill descriptions',
          items: skills
            .map(({ name, description, path }) => {
              const text = path !== undefined ? textAt(path) : undefined
              const said = (description ?? (text !== undefined ? descriptionIn(text) : undefined))?.trim()
              const kept = text !== undefined ? attempt(() => keepSkillFile(text)) : undefined
              return { name, ...(said !== undefined && said !== '' ? { text: said } : {}), ...(kept !== undefined ? { items: [{ name: 'SKILL.md', note: 'agent reads it only when it uses the skill', kept }] } : {}) }
            })
            .sort(byName),
        },
      ],
      ...(system !== undefined && system !== '' ? { system } : {}),
    }
  }
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)

/** `servers`, each with the instructions of it the agent read, as `said` has them by its name. */
export function withInstructions(servers: readonly LoadedServer[], said: (name: string) => string | undefined): LoadedServer[] {
  return servers.map(server => {
    const instructions = said(server.name)?.trim()
    return { ...server, ...(instructions !== undefined && instructions !== '' ? { instructions } : {}) }
  })
}

/**
 * `now`, with the texts it lacks and `was` has: a server's instructions, which the agent's program has only once the
 * server connected, some way into each turn, and a file's text, a skill's description or its `SKILL.md`, which could not be
 * read just then.
 * A text not there is one not read yet, never one that went, as long as the thing's note is the same: a server that gives
 * the agent nothing any more has none. A group's note on the texts of its items comes with them.
 */
export function withKnownTexts(now: LoadedEvent, was: LoadedEvent): LoadedEvent {
  const groups = new Map(was.given.map(group => [group.label, group]))
  return {
    ...now,
    given: now.given.map(group => {
      const before = groups.get(group.label)
      const known = new Map(before?.items.map(item => [item.name, item]))
      const items = group.items.map(item => withKnownText(item, known.get(item.name)))
      const note = group.note ?? (items.some(item => item.text !== undefined) ? before?.note : undefined)
      return { label: group.label, ...(note !== undefined ? { note } : {}), items }
    }),
  }
}

/** The fields in the order `loadedEvents` writes them: the log tells a change by the line's text. */
function withKnownText({ name, note, text, kept, items }: GivenItem, was: GivenItem | undefined): GivenItem {
  const known = was?.note === note ? was : undefined
  const [saidText, under] = [text ?? known?.text, items ?? known?.items]
  return {
    name,
    ...(note !== undefined ? { note } : {}),
    ...(saidText !== undefined ? { text: saidText } : {}),
    ...(kept !== undefined ? { kept } : {}),
    ...(under !== undefined ? { items: under } : {}),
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
 * When the agent reads a file it has not read yet, in words: only once it works where the file applies, in the folder it
 * is in, or its `.claude` is; a rule of the project's whole (`.claude/rules`), on what its front matter's `paths` match.
 * None for one for the whole project that its program did not read: it is none of the agent's.
 */
function readLater(path: string, cwd: string): string[] {
  const folder = dirname(path).replace(/(^|\/)\.claude(\/rules(\/.*)?)?$/, '')
  if (folder !== '' && folder !== '.') return [`agent reads it only if working inside \`${folder}/\``]
  const only = [frontMatterOf(join(cwd, path))['paths']].flat().filter(glob => typeof glob === 'string')
  return only.length > 0 ? [`agent reads it only if working ${only.every(glob => glob.endsWith('/')) ? 'inside' : 'on'} ${only.map(glob => `\`${glob}\``).join(' or ')}`] : []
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

/** The YAML front matter of a markdown file as a map; none, or one that does not parse, is empty. */
function frontMatter(text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!match) return {}
  try {
    const data: unknown = parseYaml(match[1]!)
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
