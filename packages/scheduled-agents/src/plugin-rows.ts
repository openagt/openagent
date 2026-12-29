import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PackagePlugins, ProjectRef, Settings } from '@openagt/plugins'
import { skillsOf } from '@openagt/skills/plugin'
import { RUN_SKILLS_DIR } from './names.js'
import { skillSchedule } from './schedule.js'
import { updateState, withSwitchedOn } from './state.js'

/** Switch on the scheduled rows of the plugin `plugin`'s skills in `project`, but those that start off, each as a person's switch does; answers their names. */
export async function switchOnPluginRows(project: ProjectRef, plugin: string, now: Date, { plugins, settings }: { plugins: PackagePlugins; settings: Settings }): Promise<string[]> {
  const names: string[] = []
  for (const skill of (await skillsOf(plugins, { project, options: {} })).filter(one => one.module === plugin)) {
    const md = await readFile(join(typeof skill.dir === 'string' ? skill.dir : fileURLToPath(skill.dir), 'SKILL.md'), 'utf8').catch(() => undefined)
    if (md !== undefined) names.push(...skillSchedule(skill.name, md, RUN_SKILLS_DIR).commands.filter(command => !command.startsOff).map(command => command.name))
  }
  if (names.length > 0) await updateState(project.dir, settings, state => names.reduce((next, name) => withSwitchedOn(next, name, now, { plugin }), state))
  return names
}
