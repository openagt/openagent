import { existsSync } from 'node:fs'
import { sessionFolder, worktreePath } from '@openagt/sessions/folder'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { HARNESS_SKILL_DIRS, linkSkillsInFolder, OWN_SKILL, pathWithCommands, relinkCheckout, sessionCopies, skillLink, type PackageLink, type SkillLink } from '@openagt/git-branches'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { ProjectRef, Settings } from '@openagt/plugins'
import type { SkillsOptions } from '@openagt/sessions'
import { sessionsHome } from '@openagt/local-data'
import { installedIn, installedInForce, installedSkillsFolder } from './installed.js'
import { leavingOut } from './left-out.js'
import type { SessionSkill } from './plugin.js'

/** The session {@link linkSkills} links skills for. */
export interface LinksFor {
  id: string
  /** The project it is in; none for a session with no project. */
  project?: ProjectRef | undefined
  /** The folder its agent works in. */
  workspace: string
  /** It works in the project's own folder. */
  inFolder?: boolean
  options?: SkillsOptions | undefined
  /** The `PATH` its agent has so far; this process's when absent. */
  path?: string | undefined
  settings: Settings
}

/**
 * Link a session's skills where its coding agent looks for them, once the session has where to work:
 * skills' part of a session. They are the ones the session's modules give it
 * (`skills`, `skillsOf`): every module's with no switch, and those of the plugins on in the project that the session does
 * not go without. Into a session's folder as they are; for a session in the project's own folder, into
 * the session's own; into a checkout beside the branches skill, hidden from git, with the project's own
 * skills the session leaves out taken out of this checkout alone. A checkout kept
 * from an earlier leg was made by whatever version ran then: its links are brought to what a new
 * one gets. A project's own skill of a name takes the place of the module's: an entry already in
 * the checkout is left as it is.
 *
 * Their commands (a skill's `command`) are on the `PATH` answered, the agent's, from
 * the folders of the packages that ship them: never in the checkout, whose `node_modules/.bin` the
 * project's package manager rewrites on every install (`command-link.ts`).
 *
 * The skills installed on the computer (#2847) the session gets, by its profile's and its session's
 * picks over each one's default in its project, are linked beside the modules' the same way: a
 * module's skill of a name, or the project's own, wins.
 *
 * Then the skills of the session's copies of other repositories (their own `.claude/skills` and
 * `.agents/skills`), linked beside them the same way, so the agent working on several repos has
 * each repo's skills: a skill of a name already there (the project's own, or a module's) wins.
 */
export async function linkSkills({ id, project, workspace, inFolder = false, options, path = process.env['PATH'], settings }: LinksFor, skills: readonly SessionSkill[], git: GitRunner = nodeGitRunner(), installed: string = installedSkillsFolder()): Promise<string> {
  const given = [...(await Promise.all(skills.map(skillLink))), ...(await installedLinks({ project, options, settings }, skills, installed))]
  // The first of a name is the one linked: a module's, or an installed one, before a copy's.
  const links = [...given, ...(await copySkills(id, sessionsHome()))]
  if (!project) await linkSkillsInFolder(workspace, links, git)
  // In the project's own folder nothing of the session's is put: they go in the session's own, which its agent is given beside it (`DriverStartOptions.skillsFolder`).
  else if (inFolder) await linkSkillsInFolder(worktreePath(project.dir, id), [OWN_SKILL, ...links], git, workspace)
  else await relinkCheckout(project.dir, workspace, { skills: links, without: leavingOut(options?.project, git) }, git)
  return pathWithCommands(commandsOf(given), path)
}

/** The installed skills the session gets, each linked to its folder in `folder`: one a module's skill already names is left to the module's. */
async function installedLinks({ project, options, settings }: Pick<LinksFor, 'project' | 'options' | 'settings'>, skills: readonly SessionSkill[], folder: string): Promise<SkillLink[]> {
  // Settings that cannot be read cost the session its installed skills alone, never the others.
  const installed = await installedIn(project, settings).catch(() => [])
  const taken = new Set(skills.map(skill => skill.name))
  return installedInForce(installed, options?.installed)
    .filter(skill => !taken.has(skill.name) && existsSync(join(folder, skill.name, 'SKILL.md')))
    .map(skill => ({ name: skill.name, dir: join(folder, skill.name) }))
}

/** The packages whose commands `skills` teach. */
function commandsOf(skills: readonly SkillLink[]): PackageLink[] {
  return skills.flatMap(skill => (skill.package ? [skill.package] : []))
}

/**
 * The skills of the session's copies of other repositories, each by its name, the first copy's of a
 * name kept: every folder of a copy's `.claude/skills` or `.agents/skills` that holds a SKILL.md.
 */
export async function copySkills(sessionId: string, home: string): Promise<SkillLink[]> {
  const folder = sessionFolder(home, sessionId)
  const found = new Map<string, SkillLink>()
  for (const copy of await sessionCopies(sessionId, home).catch(() => [])) {
    for (const dir of HARNESS_SKILL_DIRS) {
      const root = join(folder, copy, dir)
      for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (found.has(entry.name) || !(entry.isDirectory() || entry.isSymbolicLink())) continue
        if (existsSync(join(root, entry.name, 'SKILL.md'))) found.set(entry.name, { name: entry.name, dir: join(root, entry.name) })
      }
    }
  }
  return [...found.values()]
}
