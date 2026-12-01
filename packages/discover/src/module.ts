import { defineModule } from '@openagt/hooks'

/**
 * discover, a plugin kept per person (Rom's #2450): tips on what OpenAgent can do that is easy to
 * miss, as a card on the Overview and a page. All of it is the package's UI part (`../dashboard`),
 * and what each person opened is settings (`seen.ts`): this module only makes it a plugin.
 */
export default defineModule({ name: 'discover', plugin: { scope: 'person', label: 'Discover', about: 'Tips on what OpenAgent can do: a card on the Overview, and a page.' }, hooks: {} })
