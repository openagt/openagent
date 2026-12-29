import type { DashboardDistribution } from '@openagt/ui/cli'

/** A distribution of two modules (`small-collection.test.ts`): what they depend on comes with it. */
const SMALL: DashboardDistribution = [{ package: '@openagt/projects-ui' }, { package: '@openagt/github-auto-reply' }]

export default SMALL
