import { defineModule } from '@openagt/hooks'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * designs, a beta plugin kept per project: the mocks and designs agents make, kept in the
 * project's data on this computer (`designs/<date>_<slug>/`), so everyone on this OpenAgent sees
 * the same ones, and none goes in the repository. Its runs get the skill and the `designs` command
 * it teaches; its UI part (`../dashboard/`) adds the Designs page, a Designs tab beside a
 * session's chat, and a card in the chat for each design.
 */
export default defineModule<SkillsPlugin>({
  name: 'designs',
  plugin: { scope: 'project', label: 'Designs', about: 'Beta. Agents make mocks as designs, with options to pick from: a Designs page, and a Designs tab in a session.' },
  hooks: {},
  skills: { runSkills: () => [{ name: 'designs', dir: new URL('../', import.meta.url), command: 'designs' }] },
})
