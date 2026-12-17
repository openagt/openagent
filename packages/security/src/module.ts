import { defineModule, readSecurity, type AttentionItem, type ModuleDefinition, type Warning } from '@openagt/hooks'

/**
 * security, the module: what keeps agents away from the person's own accounts and files. Its page
 * `/secure` lists what every module warns of (`app.warnings`) and has the two switches: Secure
 * Mode, and the VM agents run in (`vm.ts`). Its own warning is that agents run on this computer
 * though it has a VM for them. A core module: always on.
 */
export const module: ModuleDefinition = defineModule({
  name: 'security',
  hooks: {
    'app.warnings': () => vmWarnings(),
    'app.attention': args => (args.project === undefined ? hint() : []),
  },
})

export default module

/** On a computer whose VM is on, its own OpenAgent says on every page that agents it runs are not in it. */
function vmWarnings(): Warning[] {
  if (readSecurity().vm !== 'on') return []
  return [
    {
      id: 'outside-vm',
      critical: true,
      words: "Agents you run here don't run in the VM.",
      detail: 'They can reach your files and logins. Run them in the VM instead.',
      bar: "**NOT SECURE**: agents you run here don't run in the VM.",
      fix: { label: 'Open the VM', href: 'https://openagent.build' },
    },
  ]
}

/** One of the first steps: to look at the page, once. */
function hint(): AttentionItem[] {
  const { secureMode, vm, seen } = readSecurity()
  if (seen || secureMode || vm !== undefined) return []
  return [{ kind: 'setup', scope: 'computer', id: 'secure', words: 'Keep your agents away from your own accounts', detail: 'Agents run as you: they can use your logins and read your files. Secure Mode and a VM keep them out.', fix: { label: 'Open Security', href: '/secure' } }]
}
