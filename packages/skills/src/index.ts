// `@openagt/skills`: the skills of OpenAgent: a run's skills linked where it works (`linkSkills`, which sessions
// calls), the skills installed on this computer (#2847), and a project's own. A module gives sessions skills
// through `./plugin` (`SkillsPlugin`). What the dashboard shows of them is `@openagt/skills-ui`.
export { frontMatter, readProjectSkills, type ProjectSkill } from './project-skills.js'
export { leavingOut, leftOutSkillPaths, projectSkillNames } from './left-out.js'
export { skillsOn, startBranch, type OnBranch, type StartBranch } from './on-branch.js'
export { linkSkills } from './in-run.js'
export { skillsOf, type GivenSkill, type RunSkill, type RunSkills, type SkillArgs, type SkillsPlugin } from './plugin.js'
export { INSTALLED_SKILLS, installSkill, installedIn, removeSkill, switchSkill, updateSkill, type Installed, type InstalledSkill, type ProjectInstalledSkill, type Updated } from './installed.js'
export { followedBy, parseSkillAddress, readRefs } from './fetch-skill.js'
export { installedPicksOf, isSkillName, type SkillsOptions } from './options.js'
