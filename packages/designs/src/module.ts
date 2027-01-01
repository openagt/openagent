import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * designs, a beta plugin kept per project: the mocks and designs agents make, kept in the
 * project's data on this computer (`designs/<date>_<slug>/`), so everyone on this OpenAgent sees
 * the same ones, and none goes in the repository. Its sessions get the skill and the `designs` command
 * it teaches; its UI part (`../dashboard/`) adds the Designs page, a Designs tab beside a
 * session's chat, and a card in the chat for each design.
 */
export default defineModule<SkillsPlugin>({
  name: 'designs',
  plugin: { scope: 'project', label: 'Designs', about: 'Beta. Agents make mocks, which you can comment on and edit: adds a Designs page, and a Designs tab in each session.' },
  skills: { sessionSkills: () => [{ name: 'designs', dir: new URL('../', import.meta.url), command: 'designs' }] },
})
