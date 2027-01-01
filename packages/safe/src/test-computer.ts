import type { LimaVm } from './lima.js'
import { vmPlaces } from './places.js'
import type { Computer } from './vm.js'

// For the tests: a computer whose VM is a few variables.

const size = { cpus: 2, memory: 4, disk: 20 }

/** A computer whose VM is a few variables: what it was asked is written down in `did`. */
export function fakeComputer(dir: string, overrides: Partial<Computer> = {}) {
  const did: string[] = []
  let vm: LimaVm | undefined
  let runs = false
  const computer: Computer = {
    platform: 'linux',
    places: vmPlaces({ XDG_CONFIG_HOME: dir }),
    service: {
      on: async (program, once) => {
        did.push(`service on${once ? ' once' : ''}: ${program.command.slice(1).join(' ')}`)
        runs = true
        if (vm) vm.running = true
      },
      atLogin: async () => void did.push('service at login'),
      off: async () => {
        did.push('service off')
        runs = false
        if (vm) vm.running = false
      },
      runs: async () => runs,
    },
    needs: async () => ({ words: ['install QEMU'], script: 'apt-get install qemu' }),
    network: async () => void did.push('network'),
    fetchLima: async () => void did.push('lima fetched'),
    read: async () => vm,
    create: async template => {
      did.push(`create ${JSON.parse(template).vmType}`)
      vm = { size, running: false }
    },
    lima: async args => (did.push(`limactl ${args.join(' ')}`), args[0] === 'delete' && (vm = undefined), ''),
    inVm: async script => (did.push(script === 'true' ? 'in vm: true' : script.includes('@openagt/install') ? 'in vm: install' : script.includes('curl') ? 'in vm: reach' : 'in vm: unpushed'), script.includes('git -C') ? '1\t0\t0\tshop\n' : ''),
    answers: async () => runs,
    switchOn: async () => void did.push('safe switched on in the VM'),
    room: async () => ({ cpus: 8, memory: 16, freeDisk: 200 }),
    ...overrides,
  }
  return { computer, did }
}
