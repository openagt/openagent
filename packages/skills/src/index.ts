// `@openagt/skills`: the skills module (#2394). Its Node part links a run's skills where it works
// (`linkSkills`, which sessions calls), the skills installed on the computer among them (#2847); its UI part is Settings ›
// Skills (`./dashboard`), which installs skills on the computer and lists each project's own, and its
// server part what that entry reads and does (`./server`). A module gives its sessions skills through
// `./plugin` (`SkillsPlugin`). From here,
// the readers the shell's message box uses for the commands and skills it offers, until the box's
// controls are the modules' own.
export { frontMatter, readProjectSkills, type ProjectSkill } from './project-skills.js'
export { leavingOut, leftOutSkillPaths, projectSkillNames } from './left-out.js'
export { skillsOn, startBranch, type OnBranch, type StartBranch } from './on-branch.js'
export { linkSkills } from './in-run.js'
export { skillsOf, type GivenSkill, type RunSkill, type RunSkills, type SkillArgs, type SkillsPlugin } from './plugin.js'
