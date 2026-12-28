import { defineModule } from '@openagt/hooks'

/**
 * skills, the module (#2394). It fills no hook: a run's skills, which the modules give through
 * `./plugin`, are linked by sessions, which calls `linkSkills` (`in-run.ts`), and Settings › Skills is the package's `./dashboard` and `./server`.
 */
export default defineModule({ name: 'skills', hooks: {} })
