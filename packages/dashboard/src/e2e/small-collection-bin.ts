#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { runCli } from '@openagt/ui/cli'

// An `openagent` of another distribution than OpenAgent's own (`small-collection.ts`), run as its own is (`bin.ts`).
runCli(process.argv.slice(2), { distribution: fileURLToPath(new URL('./small-collection.js', import.meta.url)) })
  .then(code => process.exit(code))
  .catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
