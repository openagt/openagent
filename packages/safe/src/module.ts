import { rm } from 'node:fs/promises'
import { defineModule, type AttentionItem, type ModuleDefinition, type RunContext } from '@openagt/hooks'
import { sessionStep } from '@openagt/sessions/plugin'
import { VM_ADDRESS } from './address.js'
import { readSafety, safetyPath, type Safety } from './safety.js'

/**
 * safe, a beta plugin kept per computer: what keeps agents away from the person's own
 * accounts and files. Its entry in Settings, Safe, has the two switches, Safe Mode and the VM agents run in
 * (`vm.ts`), with what agents can reach here (`warnings.ts`), whose critical ones are a red bar on
 * every page (its `app.banner`): it blocks nothing, it says. `openagent vm` is the VM from a
 * terminal, `openagent --uninstall` waits until the VM is deleted and takes off what Safe put here, and in the VM its agents are
 * told where the person opens what they run.
 */
export const module: ModuleDefinition = defineModule({
  name: 'safe',
  plugin: { scope: 'computer', label: 'Safe', about: 'Beta. Keep your agents away from your own accounts: Safe Mode, and a VM they run in.' },
  hooks: {
    'app.attention': args => (args.project === undefined ? hint() : []),
    'cli.command': [{ name: 'vm', about: 'The virtual machine your agents run in: say how it is, set it up, start, stop, resize or delete it. `openagent vm --help` says how.', run: async argv => (await import('./command.js')).runVmCommand(argv) }],
    'app.uninstall': {
      check: async () => uninstallRefusal(readSafety()),
      remove: async () => {
        await (await import('./vm.js')).removeLeftovers()
        if (process.platform === 'darwin') await (await import('./command.js')).removeMacAddress()
        await rm(safetyPath(), { force: true })
      },
    },
  },
  adds: [sessionStep({ at: 'before-agent', name: "say where the VM's servers open", run: sayVmAddress })],
})

export default module

/** What an agent in the VM is told: the person's browser reaches what it runs at the VM's address, never at `localhost`, which is their own computer's. */
export const VM_LINKS = `You run in a virtual machine. The person opens what you run here at http://${VM_ADDRESS}:<port>, not at localhost. When you give the address of a server you run, give it with ${VM_ADDRESS}.`

function sayVmAddress(ctx: RunContext): void {
  if (readSafety().vm === 'inside') ctx.context.push({ text: VM_LINKS })
}

/** Why OpenAgent may not be taken off this computer yet: a VM with OpenAgent and the agents' work in it, which `openagent vm` alone deletes. */
export function uninstallRefusal({ vm }: Pick<Safety, 'vm'>): string | undefined {
  return vm === 'on' || vm === 'off' ? "This computer has a VM with OpenAgent and your agents' work in it. Delete it first: `openagent vm delete`. Then run this again." : undefined
}

/** One of the first steps: to look at Settings › Safe, once. */
function hint(): AttentionItem[] {
  const { safeMode, vm, seen } = readSafety()
  if (seen || safeMode || vm !== undefined) return []
  return [{ kind: 'setup', scope: 'computer', id: 'safe', words: 'Keep your agents away from your own accounts', detail: 'Agents run as you: they can use your logins and read your files. Safe shows what they can reach, and a VM keeps them out.', fix: { label: 'Open Safe', settings: 'safe' } }]
}
