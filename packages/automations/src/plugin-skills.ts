import { fileURLToPath } from 'node:url'
import { commandDirs, skillLink } from '@openagt/git-branches'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { PackagePlugins } from '@openagt/plugins'
import { projectOf } from '@openagt/sessions'
import { skillsOf } from '@openagt/skills/plugin'
import type { Unlisted } from './schedule.js'

/** A skill a plugin on in the project gives its sessions: its name, its folder, and the plugin. */
export interface PluginSkill {
  name: string
  /** Its folder, `SKILL.md` and the files beside it. */
  dir: string
  plugin: string
  /** The plugin's name as a person reads it (`GitHub replies`). */
  label: string
  /** The folders of the commands it names, which every automation's check runs by name, as a session's agent does: on the check's PATH. */
  commands?: string[]
}

/** The plugins' skills, and what could not be read of them. */
export interface PluginSkills {
  skills: PluginSkill[]
  unreadable: Unlisted[]
}

/**
 * The skills the plugins on in the project give its sessions (`SkillsPlugin`, #2394), read as a session's own
 * process reads them. A scheduler started by hand, outside OpenAgent, has no plugin, and schedules only
 * the project's own skills. A plugin whose skills could not be read is named with why.
 */
export async function pluginSkills(repo: string, plugins: PackagePlugins, git: GitRunner = nodeGitRunner()): Promise<PluginSkills> {
  const unreadable: Unlisted[] = []
  const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))
  try {
    const report = (module: string, _call: string, error: unknown): void => void unreadable.push({ skill: `the ${module} plugin's skills`, reason: said(error) })
    const project = await projectOf(repo, git)
    const skills = await skillsOf({ ...plugins, report }, { ...(project ? { project } : {}), options: {} })
    const listed = await Promise.all(
      skills.map(async (skill): Promise<PluginSkill> => {
        const link = await skillLink(skill).catch(() => undefined)
        const commands = link?.package ? commandDirs([link.package]) : []
        return { name: skill.name, dir: skill.dir instanceof URL ? fileURLToPath(skill.dir) : skill.dir, plugin: skill.module, label: plugins.modules.find(module => module.name === skill.module)?.plugin?.label ?? skill.module, ...(commands.length > 0 ? { commands } : {}) }
      }),
    )
    return { skills: listed, unreadable }
  } catch (err) {
    return { skills: [], unreadable: [...unreadable, { skill: "the plugins' skills", reason: said(err) }] }
  }
}
