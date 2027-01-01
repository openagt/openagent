import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { helpRows, helpText, unknownWord, usageError } from '@openagt/command'
import { VM_URL } from './address.js'
import { unpushedWords } from './in-vm.js'
import { ADDRESS_PLIST, macAddressRemoval, type Needs } from './needs.js'
import { proposedSize, sizeAdvice, type VmSize } from './size.js'
import { STEPS, deleteVm, resizeVm, setUpVm, startVm, stopVm, thisComputer, unable, unpushedWork, vmState, type Computer, type VmState } from './vm.js'

// `openagent vm`: the VM from a terminal, with no dashboard needed. Settings › Safe does the same
// through the same functions.

const SIZE = '[--cpus <n>] [--memory <GB>] [--disk <GB>]'

const COMMANDS: [string, string][] = [
  ['openagent vm', "Show the VM's state and these commands."],
  [`openagent vm on ${SIZE}`, 'Start the VM, now and whenever you sign in. The first time, this sets it up, by default with half of your CPUs and memory and up to 100 GB of disk.'],
  ['openagent vm off', 'Stop the VM and keep it.'],
  [`openagent vm resize ${SIZE}`, 'Change the size of the VM, which restarts it if it is running. Its disk can only grow.'],
  ['openagent vm delete [--yes]', "Delete the VM and everything in it. Work that isn't pushed is listed first, and you are asked to confirm."],
]

const HELP = `${helpText('Run your agents in a virtual machine, where they cannot reach your files, your logins or the programs on your computer.')}

${helpRows(['Usage:', ...COMMANDS])}`

export interface VmIO {
  out: (line: string) => void
  err: (line: string) => void
  /** Ask the person, who types yes or not. */
  confirm: (question: string) => Promise<boolean>
  /** Run a script as the administrator, in this terminal, which asks for the password. */
  admin: (needs: Needs) => Promise<void>
}

const terminal: VmIO = {
  out: line => process.stdout.write(`${line}\n`),
  err: line => process.stderr.write(`${line}\n`),
  async confirm(question) {
    if (!process.stdin.isTTY) return false
    const asking = createInterface({ input: process.stdin, output: process.stdout })
    try {
      return /^y(es)?$/i.test((await asking.question(`${question} [y/N] `)).trim())
    } finally {
      asking.close()
    }
  },
  admin: needs =>
    new Promise((resolve, reject) => {
      spawn('sudo', ['/bin/sh', '-c', needs.script], { stdio: 'inherit' })
        .on('error', reject)
        .on('close', code => (code === 0 ? resolve() : reject(new Error('`sudo` did not accept the password, or a command it ran failed: see its output above.'))))
    }),
}

/** `openagent --uninstall` on a Mac: the VM's address taken off, as the administrator in this terminal. Nothing is asked where it was never given. */
export async function removeMacAddress(io: Pick<VmIO, 'out' | 'admin'> = terminal): Promise<void> {
  if (!existsSync(ADDRESS_PLIST)) return
  io.out("◆ taking off the VM's address")
  await io.admin({ words: ["take off the VM's address"], script: macAddressRemoval() })
}

/** `openagent vm`, typed with the words after it. */
export async function runVmCommand(argv: string[], io: VmIO = terminal, computer: Computer = thisComputer()): Promise<number> {
  const usage = (said: string) => (io.err(usageError('openagent vm', said)), 2)
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { cpus: { type: 'string' }, memory: { type: 'string' }, disk: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, help: { type: 'boolean', short: 'h' } } })
  } catch (err) {
    return usage(err instanceof Error ? err.message : String(err))
  }
  const { values, positionals } = parsed
  if (values.help) return io.out(HELP), 0
  const [verb, ...more] = positionals
  if (more.length > 0) return usage(unknownWord(more[0]!))
  const sized = values.cpus !== undefined || values.memory !== undefined || values.disk !== undefined
  if (sized && verb !== 'on' && verb !== 'resize') return usage('--cpus, --memory and --disk go with `on` and `resize`')
  if (values.yes && verb !== 'delete') return usage('--yes goes with `delete`')
  /** The size said, the rest as it is in `base`. */
  const size = (base: VmSize): VmSize => ({ cpus: Number(values.cpus ?? base.cpus), memory: Number(values.memory ?? base.memory), disk: Number(values.disk ?? base.disk) })
  try {
    const state = await vmState(computer)
    switch (verb) {
      case undefined:
        for (const line of stateLines(state)) io.out(line)
        io.out(`\n${helpRows(COMMANDS)}`)
        return 0
      case 'on': {
        if (state.vm !== 'none') {
          if (sized) return usage('the VM is set up already: `openagent vm resize` changes its size')
          // Started again, it would stop every agent in it.
          if (state.vm === 'on' && state.answers) return io.out('◆ The VM is already running.'), opened(io)
          io.out('◆ Starting the VM')
          await startVm(computer)
          return opened(io)
        }
        const cannot = await unable()
        if (cannot) return io.err(cannot.words), 1
        const room = await computer.room()
        const picked = size(proposedSize(room))
        io.out(`◆ Setting up a VM for your agents: ${sizeWords(picked)}`)
        const advice = sizeAdvice(picked, room)
        if (advice) io.out(`  ${advice}`)
        await setUpVm(
          {
            size: picked,
            admin: needs => (io.out(`  \`sudo\` needs your password to ${needs.words.join(' and to ')}.`), io.admin(needs)),
            onStep: step => io.out(`◆ ${STEPS[step]}`),
          },
          computer,
        )
        return opened(io)
      }
      case 'off':
        io.out('◆ Stopping the VM')
        await stopVm(computer)
        io.out('◆ The VM is stopped, and kept: `openagent vm on` starts it again.')
        return 0
      case 'resize': {
        if (!sized) return usage('say the size: --cpus, --memory or --disk')
        if (!state.size) return io.err('This computer has no VM yet: `openagent vm on` sets one up.'), 1
        const picked = size(state.size)
        io.out(`◆ Resizing the VM: ${sizeWords(picked)}${state.vm === 'on' ? '. The VM restarts for this.' : ''}`)
        await resizeVm(picked, computer)
        io.out('◆ Done')
        return 0
      }
      case 'delete': {
        if (state.vm === 'none') return io.err('This computer has no VM.'), 1
        const unpushed = await unpushedWork(computer)
        if (unpushed === undefined) io.out("The VM may hold work that isn't pushed. To check, start it first: `openagent vm on`.")
        else if (unpushed.length === 0) io.out("All work in the VM's repos is pushed.")
        else for (const line of ["This work isn't pushed, and will be lost:", ...unpushed.map(one => `  ${unpushedWords(one)}`)]) io.out(line)
        if (!values.yes && !(await io.confirm('Delete the VM and everything in it?'))) return io.out('Nothing was deleted.'), 1
        io.out('◆ Deleting the VM')
        await deleteVm(computer)
        io.out('◆ The VM is deleted. Your agents run on this computer again, at http://localhost:4200')
        return 0
      }
      default:
        return usage(unknownWord(verb))
    }
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  }
}

function opened(io: VmIO): number {
  io.out(`◆ The VM is on. Its OpenAgent is at ${VM_URL}`)
  io.out('  The VM starts whenever you sign in. OpenAgent on this computer stays at http://localhost:4200.')
  io.out('  Its automations still start agents outside the VM: switch them off on its Automations page, and set them up again in the VM.')
  return 0
}

/** A size as people say one: "4 CPUs, 8 GB of memory, 100 GB of disk". */
export function sizeWords({ cpus, memory, disk }: VmSize): string {
  return `${cpus} CPU${cpus === 1 ? '' : 's'}, ${memory} GB of memory, up to ${disk} GB of disk`
}

/** How the VM is, in a line or two. */
function stateLines({ vm, answers, size, doing, failed }: VmState): string[] {
  const how =
    doing !== undefined
      ? `The VM: ${doing.step ? STEPS[doing.step] : `${doing.what} under way`}…`
      : vm === 'none'
        ? 'This computer has no VM: your agents can reach your files and logins.'
        : vm === 'off'
          ? 'The VM is stopped.'
          : answers
            ? `The VM is on: ${VM_URL}`
            : 'The VM is on, but its OpenAgent does not answer. It may still be starting: check again in a minute, or restart the VM with `openagent vm on`.'
  return [how, ...(size ? [`It has ${sizeWords(size)}.`] : []), ...(failed ? [`Could not ${failed.what} the VM: ${failed.words}`] : [])]
}
