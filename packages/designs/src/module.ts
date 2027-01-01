import { rm } from 'node:fs/promises'
import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'

/**
 * designs, a beta plugin kept per project: the mocks and designs agents make, kept in the
 * project's data on this computer (`designs/<date>_<slug>/`), so everyone on this OpenAgent sees
 * the same ones, and none goes in the repository. Its sessions get the skill and the `designs` command
 * it teaches; its UI part (`../dashboard/`) adds the Designs page, a Designs tab beside a
 * session's chat, and a card in the chat for each design. The small pictures of them it keeps, made
 * again when missing, go with OpenAgent.
 */
export default defineModule<SkillsPlugin & UiPlugin>({
  name: 'designs',
  plugin: { scope: 'project', label: 'Designs', about: 'Beta. Agents make mocks, which you can comment on and edit: adds a Designs page, and a Designs tab in each session.' },
  skills: { sessionSkills: () => [{ name: 'designs', dir: new URL('../', import.meta.url), command: 'designs' }] },
  ui: { uninstall: { remove: async () => rm((await import('./thumbs.js')).thumbsDir(), { recursive: true, force: true }) } },
})
