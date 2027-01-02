// skills' part of a session's options: which skills it gets.

/** skills' slice: which of the project's own skills the session gets, and which of the skills installed on the computer. The modules' skills are their plugins' to switch (`PluginsOptions`). */
export interface SkillsOptions {
  /**
   * Which of the project's own skills the session gets: every one, none, or the ones named. Absent, its
   * profile's, and every one when that names none. A named skill the project does not have is not there.
   */
  project?: 'all' | 'none' | string[]
  /**
   * The skills installed on the computer (Settings › Skills) the session gets or goes without, by
   * name: `true` on, `false` off. Absent, its profile's; a skill neither names follows its project's
   * switch, else its own default, picked as it was installed. A named skill the computer does not
   * have is not there.
   */
  installed?: Record<string, boolean>
}

/** Whether a word is a skill's name, as an agent provider lists it and its text's front matter names it: `tickets`, `plan-tickets`. */
export function isSkillName(name: unknown): name is string {
  return typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name)
}

/**
 * A pick of installed skills ({@link SkillsOptions.installed}) as a profile, a record or the
 * environment keeps one, as far as it is one: each skill's name with `true` or `false`, anything
 * else left out; none when nothing is left.
 */
export function installedPicksOf(value: unknown): Record<string, boolean> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const picks = Object.entries(value).filter((entry): entry is [string, boolean] => isSkillName(entry[0]) && typeof entry[1] === 'boolean')
  return picks.length > 0 ? Object.fromEntries(picks) : undefined
}
