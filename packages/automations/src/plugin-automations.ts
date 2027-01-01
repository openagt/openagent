import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PackagePlugins, ProjectRef, Settings } from '@openagt/plugins'
import { skillsOf } from '@openagt/skills/plugin'
import { SESSION_SKILLS_DIR } from './names.js'
import { readPicks } from './picks.js'
import { readSchedule, skillSchedule } from './schedule.js'
import { updateState, withSwitchedOff, withSwitchedOn } from './state.js'

/** An automation that comes and goes with its plugin (`with-plugin`), and that plugin, by its module's name. */
export interface PluginAutomation {
  automation: string
  plugin: string
}

/**
 * Have the automations of `project` that come and go with their plugin (`with-plugin`) stand as it does: on where it
 * is on, off where it is off. Answers those that are on.
 */
export async function followPlugins(project: ProjectRef, now: Date, { plugins, settings }: { plugins: PackagePlugins; settings: Settings }): Promise<PluginAutomation[]> {
  const { automations } = await readSchedule(project.dir, plugins)
  const following = automations.flatMap(({ name, plugin, withPlugin }) => (plugin !== undefined && withPlugin !== undefined ? [{ automation: name, plugin }] : []))
  const switched = Object.keys((await readPicks(project.dir, settings)).switches ?? {})
  const on = following.filter(one => !switched.includes(one.automation))
  // One switched on and scheduled no more: an automation its plugin took with it as it was switched off, or a skill's that is gone for now, whose switch stays.
  const gone = switched.filter(automation => !automations.some(one => one.name === automation))
  const off = gone.length > 0 ? (await automationsOfPluginsOff(project, plugins)).filter(automation => gone.includes(automation)) : []
  if (on.length + off.length > 0) {
    await updateState(project.dir, settings, state => on.reduce((next, { automation, plugin }) => withSwitchedOn(next, automation, now, { plugin }), off.reduce(withSwitchedOff, state)))
  }
  return following
}

/** The automations that come and go with their plugin, of the plugins that are off in `project`. */
async function automationsOfPluginsOff(project: ProjectRef, plugins: PackagePlugins): Promise<string[]> {
  const on = new Set((await plugins.on(project)).map(module => module.name))
  const names: string[] = []
  for (const skill of (await skillsOf(plugins, { project, options: {} }, { every: true })).filter(one => !on.has(one.module))) {
    const md = await readFile(join(typeof skill.dir === 'string' ? skill.dir : fileURLToPath(skill.dir), 'SKILL.md'), 'utf8').catch(() => undefined)
    if (md !== undefined) names.push(...skillSchedule(skill.name, md, SESSION_SKILLS_DIR).automations.filter(automation => automation.withPlugin !== undefined).map(automation => automation.name))
  }
  return names
}
