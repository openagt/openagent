import { defineModule, type ModuleDefinition } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { isOnGithub, type GithubRunDeps } from './in-run.js'

/**
 * github, the module (#2394): its skill, with the command it teaches, is in every run of a project
 * on GitHub: its text says the project's pull requests are there, which is wrong anywhere else.
 * What a run does on GitHub is `in-run.ts`'s, which sessions calls; OpenAgent's accounts there,
 * outside a run, are `git-accounts.ts`'s.
 */
export function githubModule({ onGithub = isOnGithub }: Pick<GithubRunDeps, 'onGithub'> = {}): ModuleDefinition & SkillsPlugin {
  return defineModule<SkillsPlugin>({
    name: 'github',
    skills: {
      // A session with no project too: it works on GitHub in its copies of repos (its pull requests, their comments) as a project's session does in its checkout.
      runSkills: async ({ project }) => (!project || (await onGithub(project.dir)) ? [{ name: 'github', dir: new URL('../', import.meta.url), command: 'github' }] : []),
    },
  })
}

export default githubModule()
