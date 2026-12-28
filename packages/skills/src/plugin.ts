// `@openagt/skills/plugin`: the skills a module gives the sessions it is on for (#3194). It imports
// nothing of skills' own, so a plugin's module stays quick to load.
import { defineHook, type PackageHooks, type ProjectRef, type RunAgent, type RunOptions } from '@openagt/hooks'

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
  agent?: Pick<RunAgent, 'id' | 'ownQuestionTool'>
  options?: RunOptions
}

/** A module's skills for a session: none where they do not apply (github's on a project that is not on GitHub). */
export type RunSkills = (args: SkillArgs) => readonly RunSkill[] | Promise<readonly RunSkill[]>

const NAME = 'run skills'

/** The skills a module gives the sessions it is on for, an entry of its `adds`. */
export const runSkills = defineHook<RunSkills>(NAME, { inRuns: true })

/** A skill, with the module that gives it. */
export interface GivenSkill extends RunSkill {
  module: string
}

/**
 * The skills the modules on for a session give it, in the distribution's order; with `every`, every
 * module's, the plugins that are off too: what a clean-up takes back the rules hiding their links for.
 * A second skill of a name already given is left out, and one module that throws gives none.
 */
export async function skillsOf(hooks: PackageHooks, args: SkillArgs, { every = false }: { every?: boolean } = {}): Promise<GivenSkill[]> {
  const { project, options } = args
  const given = new Map<string, GivenSkill>()
  for (const { module, value: skills } of await hooks.added(runSkills, { every, ...(project ? { project } : {}), ...(options ? { options } : {}) })) {
    try {
      for (const skill of await skills(args)) {
        const first = given.get(skill.name)
        if (first) hooks.report(module, NAME, new Error(`${first.module} gives a skill named ${skill.name} already`))
        else given.set(skill.name, { ...skill, module })
      }
    } catch (error) {
      hooks.report(module, NAME, error)
    }
  }
  return [...given.values()]
}
