import { fileURLToPath } from 'node:url'
import { mergeConfig } from 'vitest/config'
import { moduleTests } from '../../ui/dashboard/module/vite.ts'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The pages of sessions are tested as the dashboard's own parts are: in the page `ui`'s tests set up.
export default mergeConfig(moduleTests(import.meta.url), { test: { setupFiles: [at('../../ui/dashboard/vitest.setup.ts'), at('./vitest.setup.ts')] } })
