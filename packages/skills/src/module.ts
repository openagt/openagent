import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { HARNESS_SKILL_DIRS, liftSkillRules, linkSkill, linkSkillsInFolder, nodeGitRunner, OWN_SKILL, pathWithCommands, relinkCheckout, sessionCopies, sessionFolder, skillLink, type PackageLink, worktreePath, type SkillLink } from '@openagt/git-branches'
import { type GitRunner, defineModule, RunOrder, sessionsHome, worksInFolder, type ModuleDefinition, type RunContext } from '@openagt/hooks'
import { installedIn, installedInForce, installedSkillsFolder } from './installed.js'
import { leavingOut } from './left-out.js'

/**
 * skills, the module (#2394): a run's skills, linked where its coding agent looks for them, at
 * `RunOrder.SKILLS`. They are the ones the run's modules give it (`run.skills`): every core
 * module's, and those of the plugins on in the project that the run does not go without. Into a
 * session's folder as they are; for a run in the project's own folder, into the run's own; into a checkout beside the branches skill, hidden from git, with
 * the project's own skills the run leaves out taken out of this checkout alone. A checkout kept
 * from an earlier leg was made by whatever version ran then: its links are brought to what a new
 * one gets. A project's own skill of a name takes the place of the module's: an entry already in
 * the checkout is left as it is.
 *
 * Their commands (a skill's `command`, and the branches skill's own) are on the agent's PATH, from
 * the folders of the packages that ship them: never in the checkout, whose `node_modules/.bin` the
 * project's package manager rewrites on every install (`command-link.ts`).
 *
 * The skills installed on the computer (#2847) the run gets, by its profile's and its session's
 * picks over each one's default in its project, are linked beside the modules' the same way: a
 * module's skill of a name, or the project's own, wins.
 *
 * Then the skills of the run's copies of other repositories (their own `.claude/skills` and
 * `.agents/skills`), linked beside them the same way, so the agent working on several repos has
 * each repo's skills: a skill of a name already there (the project's own, or a module's) wins.
 *
 * A project removed with its files has the rules that hid those links lifted (`app.lifecycle`).
 */
export function skillsModule(deps: { git?: GitRunner; installed?: string } = {}): ModuleDefinition {
  const git = deps.git ?? nodeGitRunner()
  return defineModule({
    name: 'skills',
    hooks: {
      'run.step': [{ order: RunOrder.SKILLS, name: 'link the skills', run: ctx => linkSkills(ctx, git, deps.installed ?? installedSkillsFolder()) }],
      'app.lifecycle': {
        // A project removed with its files: the rules that hid the links of the skills its sessions got, whichever modules were on for them: every module's.
        projectRemoved: async (project, app, { files }) => {
          if (files) await liftSkillRules(project.dir, await Promise.all((await app.skills({ project }, { every: true })).map(skillLink)), git)
        },
      },
    },
  })
}

export default skillsModule()

async function linkSkills(ctx: RunContext, git: GitRunner, installed: string): Promise<void> {
  const workspace = ctx.workspace
  if (workspace === undefined) return
  const given = [...(await Promise.all(ctx.skills.map(skillLink))), ...(await installedLinks(ctx, installed))]
  ctx.env['PATH'] = pathWithCommands(commandsOf([OWN_SKILL, ...given]), ctx.env['PATH'] ?? process.env['PATH'])
  // The first of a name is the one linked: a module's, or an installed one, before a copy's.
  const links = [...given, ...(await copySkills(ctx.id, sessionsHome()))]
  if (!ctx.project) await linkSkillsInFolder(workspace, links, git)
  // In the project's own folder nothing of the run's is put: they go in the run's own, which its agent is given beside it (`DriverStartOptions.skillsFolder`).
  else if (worksInFolder(ctx.options)) await linkSkillsInFolder(worktreePath(ctx.project.dir, ctx.id), [OWN_SKILL, ...links], git, workspace)
  else await relinkCheckout(ctx.project.dir, workspace, { skills: links, without: leavingOut(ctx.options.skills?.project, git) }, git)
}

/** The installed skills the run gets, each linked to its folder in `folder`: one a module's skill already names is left to the module's. */
async function installedLinks(ctx: RunContext, folder: string): Promise<SkillLink[]> {
  // Settings that cannot be read cost the run its installed skills alone, never the others.
  const installed = await installedIn(ctx.project, ctx.settings).catch(() => [])
  const taken = new Set(ctx.skills.map(skill => skill.name))
  return installedInForce(installed, ctx.options.skills?.installed)
    .filter(skill => !taken.has(skill.name) && existsSync(join(folder, skill.name, 'SKILL.md')))
    .map(skill => ({ name: skill.name, dir: join(folder, skill.name) }))
}

/** The packages whose commands `skills` teach. */
function commandsOf(skills: readonly SkillLink[]): PackageLink[] {
  return skills.flatMap(skill => (skill.package ? [skill.package] : []))
}

/**
 * The skills of the run's copies of other repositories, each by its name, the first copy's of a
 * name kept: every folder of a copy's `.claude/skills` or `.agents/skills` that holds a SKILL.md.
 */
export async function copySkills(agentId: string, home: string): Promise<SkillLink[]> {
  const folder = sessionFolder(home, agentId)
  const found = new Map<string, SkillLink>()
  for (const copy of await sessionCopies(agentId, home).catch(() => [])) {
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
