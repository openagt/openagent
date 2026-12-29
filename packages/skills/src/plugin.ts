// `@openagt/skills/plugin`: the skills a module gives the sessions it is on for (#3194). It imports
// nothing of skills' own, so a plugin's module stays quick to load.
import type { ModuleDefinition, PackagePlugins, ProjectRef, RunPlugins } from '@openagt/plugins'

/** A skill a module gives a session: linked where the session works, for every coding agent. */
export interface RunSkill {
  /** Its name, as its `SKILL.md` front matter says it. */
  name: string
  /** Its folder: `SKILL.md` and the files beside it. */
  dir: string | URL
  /** The command it teaches, by its package's bin name: on the agent's PATH with it. */
  command?: string
}

/** What a module is asked its skills with. */
export interface SkillArgs {
  /** The project the session is in; none for a session with no project. */
  project?: ProjectRef
  /** The coding agent the session is on (`claude-code`): one with its own ask tool needs no skill that teaches asking. */
  agent?: { readonly id: string; readonly ownQuestionTool?: boolean }
  /** The session's options, as far as they say which plugins it has. */
  options?: RunPlugins
}

/** A module's skills for a session: none where they do not apply (github's on a project that is not on GitHub). */
export type RunSkills = (args: SkillArgs) => readonly RunSkill[] | Promise<readonly RunSkill[]>

/** What a module gives skills (#3220): `defineModule<SkillsPlugin>({ ..., skills: { runSkills } })`. */
export interface SkillsPlugin {
  skills: {
    /** The skills it gives the sessions it is on for. */
    runSkills?: RunSkills
  }
}

/** A skill, with the module that gives it. */
export interface GivenSkill extends RunSkill {
  module: string
}

/**
 * The skills the modules on for a session give it, in the distribution's order; with `every`, every
 * module's, the plugins that are off too: what a clean-up takes back the rules hiding their links for.
 * A second skill of a name already given is left out, and one module that throws gives none.
 */
export async function skillsOf(plugins: PackagePlugins, args: SkillArgs, { every = false }: { every?: boolean } = {}): Promise<GivenSkill[]> {
  const modules: readonly (ModuleDefinition & Partial<SkillsPlugin>)[] = every ? plugins.modules : await plugins.on<SkillsPlugin>(args.project, args.options)
  const given = new Map<string, GivenSkill>()
  for (const { name: module, skills } of modules) {
    const report = (error: unknown): void => plugins.report(module, 'skills.runSkills', error)
    try {
      for (const skill of (await skills?.runSkills?.(args)) ?? []) {
        const first = given.get(skill.name)
        if (first) report(new Error(`${first.module} gives a skill named ${skill.name} already`))
        else given.set(skill.name, { ...skill, module })
      }
    } catch (error) {
      report(error)
    }
  }
  return [...given.values()]
}
