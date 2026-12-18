#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { runCli } from '@openagt/ui/cli'

// `openagent`: the dashboard's command (`@openagt/ui`), serving this distribution's modules
// (`distribution.ts`); `openagent --uninstall` is the install's (#2394, decision 39), and
// `openagent vm` security's (#2828), each loaded only then. From a git checkout, the dashboard runs under its launcher, which starts it again into a
// new build after an update (#2452). Exited outright once the command is done: a handle left over (a child, a timer, a socket)
// must not keep the process up after the dashboard stopped (#2141).
runCli(process.argv.slice(2), {
  distribution: fileURLToPath(new URL('./distribution.js', import.meta.url)),
  launch: fileURLToPath(import.meta.url),
  uninstall: async argv => (await import('@openagt/install')).runCommand('uninstall', argv),
  vm: async argv => (await import('@openagt/security/command')).runVmCommand(argv),
})
  .then(code => process.exit(code))
  .catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
