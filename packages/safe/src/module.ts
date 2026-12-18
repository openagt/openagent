import { RunOrder, VM_ADDRESS, defineModule, readSafety, type AttentionItem, type AutomationRoom, type ModuleDefinition, type RunContext } from '@openagt/hooks'

/**
 * safe, an experimental plugin kept per computer: what keeps agents away from the person's own
 * accounts and files. Its page `/safe` has the two switches, Safe Mode and the VM agents run in
 * (`vm.ts`), with what agents can reach here (`warnings.ts`), whose critical ones are a red bar on
 * every page (its `app.banner`). While the VM is on, the computer's own automations wait
 * (`automation.limit`); in the VM, its agents are told where the person opens what they run.
 */
export const module: ModuleDefinition = defineModule({
  name: 'safe',
  plugin: { scope: 'computer', label: 'Safe', about: 'Experimental. Keep your agents away from your own accounts: Safe Mode, and a VM they run in.' },
  hooks: {
    'app.attention': args => (args.project === undefined ? hint() : []),
    'automation.limit': async (): Promise<AutomationRoom> => (readSafety().automationsPaused ? { reason: PAUSED } : {}),
    'run.step': [{ order: RunOrder.CONTEXT, name: "say where the VM's servers open", run: sayVmAddress }],
  },
})

export default module

/** Why the computer's automations wait while its VM is on. */
export const PAUSED = 'Paused on this computer while its VM is on: your agents run in the VM now. Switch them back on on the page Safe.'

/** What an agent in the VM is told: the person's browser reaches what it runs at the VM's address, never at `localhost`, which is their own computer's. */
export const VM_LINKS = `You run in a virtual machine. The person opens what you run here at http://${VM_ADDRESS}:<port>, not at localhost: their localhost is their own computer's. When you give the address of a server you run, give it with ${VM_ADDRESS}.`

function sayVmAddress(ctx: RunContext): void {
  if (readSafety().vm === 'inside') ctx.context.push({ text: VM_LINKS })
}

/** One of the first steps: to look at the page, once. */
function hint(): AttentionItem[] {
  const { safeMode, vm, seen } = readSafety()
  if (seen || safeMode || vm !== undefined) return []
  return [{ kind: 'setup', scope: 'computer', id: 'safe', words: 'Keep your agents away from your own accounts', detail: 'Agents run as you: they can use your logins and read your files. Safe Mode and a VM keep them out.', fix: { label: 'Open Safe', href: '/safe' } }]
}
