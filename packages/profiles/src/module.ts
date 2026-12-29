import { defineModule } from '@openagt/plugins'

/** The agent profiles: this computer's, and so every project's sessions'. */
export default defineModule({ name: 'profiles', for: 'computer' })
