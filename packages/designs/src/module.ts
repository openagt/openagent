import { defineModule } from '@openagt/hooks'

/**
 * designs, an experimental plugin kept per computer: the mocks and designs agents make, in the
 * project's repository (`designs/<date>_<slug>/`), so the whole team sees the same ones. Its runs
 * get the skill and the `designs` command it teaches; its UI part (`../dashboard/`) adds the
 * Designs page, a Designs tab beside a session's chat, and a card in the chat for each design.
 */
export default defineModule({
  name: 'designs',
  plugin: { scope: 'computer', label: 'Designs', about: 'Experimental. Agents make mocks as designs in the repo’s designs/ folder: a Designs page, and a Designs tab in a session.' },
  hooks: {
    'run.skills': () => [{ name: 'designs', dir: new URL('../', import.meta.url), command: 'designs' }],
  },
})
