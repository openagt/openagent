import { fileURLToPath } from 'node:url'
import { mergeConfig } from 'vitest/config'
import { moduleTests } from '@openagt/ui/vite'

export default mergeConfig(moduleTests(import.meta.url), { test: { setupFiles: [fileURLToPath(new URL('./vitest.setup.ts', import.meta.url))] } })
