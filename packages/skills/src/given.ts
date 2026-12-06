import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { HARNESS_SKILL_DIRS, type SkillLink } from '@openagt/git-branches'
import type { ListedSkill } from '@openagt/hooks'
import { frontMatter } from './project-skills.js'

/**
 * Of `links`, the skills the agent working in `folder` has from them, as its harness lists them to
 * it: its name and its description (#2527). A link stands where a harness looks (`.claude/skills`,
 * `.agents/skills`) unless the folder held an entry of that name already, the project's own, which
 * is the agent's in its place: that one is the project's, and not said here.
 */
export async function givenSkills(folder: string, links: readonly SkillLink[]): Promise<ListedSkill[]> {
  const given: ListedSkill[] = []
  for (const link of links) {
    const dir = await realpath(link.dir).catch(() => link.dir)
    const linked = await Promise.all(HARNESS_SKILL_DIRS.map(at => realpath(join(folder, at, link.name)).then(path => path === dir, () => false)))
    if (!linked.includes(true)) continue
    const text = await readFile(join(dir, 'SKILL.md'), 'utf8').catch(() => '')
    const description = frontMatter(text)['description']
    given.push({ name: link.name, ...(typeof description === 'string' && description.trim() !== '' ? { description: description.trim() } : {}) })
  }
  return given
}
