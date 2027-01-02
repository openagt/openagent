import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { gitAt, gitTree } from './git-tree.js'
import { parse as parseYaml } from 'yaml'

/** Where agent providers read a project's skills: Claude Code's folder, and the shared one Codex reads. */
export const SKILLS_DIRS = ['.claude/skills', '.agents/skills'] as const

/**
 * A project's own skills (#2394, its agent skills): the ones its repository keeps where the
 * agent providers read them, committed or added with `npx skills add`. OpenAgent lists them, offers
 * the ones written to be run by a person as commands, and lets a session leave some out. It never
 * installs, writes or updates them.
 */

/** One of the project's own skills, as its folder holds it. */
export interface ProjectSkill {
  /** What an agent provider lists it by, and what a command is typed as after the slash: its folder's name. */
  name: string
  /** The `description` of its front matter, when it has one: the line an agent reads to decide when to use it. */
  description?: string
  /**
   * Whether it is a command: written to be run by a person or a runner, never picked up by the
   * agent on its own (`disable-model-invocation: true`). Typed alone, a skill that teaches the agent
   * how to do something (the tickets, the queue) would start an agent with nothing to do.
   */
  command: boolean
}

/** The name a skill's folder can have: one an agent provider lists, and a slash command can be typed as. */
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/

/**
 * The project's own skills in the folder at `root`, by name: every folder under the agent providers'
 * skills folders with a `SKILL.md` that can be read. A skill in both folders is listed once, and its
 * first readable copy decides, as with the agent provider: a later folder's copy of a skill already
 * read is not looked at. A project with no skills folder has none.
 */
export async function readProjectSkills(root: string, ref?: string): Promise<ProjectSkill[]> {
  const tree = ref === undefined ? {
    list: (path: string) => readdir(join(root, path)).catch(() => []),
    read: (path: string) => readFile(join(root, path), 'utf8').catch(() => undefined),
  } : gitTree(root, ref, gitAt(ref, nodeGitRunner()))
  const skills = new Map<string, ProjectSkill>()
  for (const dir of SKILLS_DIRS) {
    for (const name of await tree.list(dir)) {
      if (skills.has(name) || !SKILL_NAME.test(name)) continue
      const text = await tree.read(`${dir}/${name}/SKILL.md`)
      if (text === undefined) continue
      const front = frontMatter(text)
      const description = typeof front['description'] === 'string' ? front['description'].trim() : ''
      skills.set(name, { name, ...(description ? { description } : {}), command: front['disable-model-invocation'] === true })
    }
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The YAML front matter of a markdown file as a map; none, or one that does not parse, is empty. */
export function frontMatter(text: string): Record<string, unknown> {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  return yaml === undefined ? {} : (yamlMap(yaml) ?? yamlMap(wordsQuoted(yaml)) ?? {})
}

/** What `yaml` holds, when it parses and is a map. */
function yamlMap(yaml: string): Record<string, unknown> | undefined {
  try {
    const data: unknown = parseYaml(yaml)
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** `yaml` as an agent provider reads it: a line that is no YAML alone (`description: Use when: …`, `argument-hint: [a] [b]`) has its words for its value. */
const wordsQuoted = (yaml: string): string =>
  yaml.replace(/^([\w-]+): +(.+)$/gm, (line, key: string, words: string) => (yamlMap(line) ? line : `${key}: ${JSON.stringify(words)}`))
