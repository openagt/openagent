import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { plist, run, succeeds, unitWord } from '@openagt/install'

// The VM as a service of the person's: started at login, and again when it ends by itself. It is
// its own, not a child of the dashboard's: an update of OpenAgent starts the dashboard again, and
// must not stop the VM with every agent in it.

/** What runs the VM, and with which variables. */
export interface VmProgram {
  command: readonly [string, ...string[]]
  env: { [name: string]: string }
  /** Where it prints, where the system keeps it nowhere itself. */
  log: string
}

/** How long the VM has to end well: its Linux stops the OpenAgent in it, which pauses its agents where they can go on. */
const STOP_SECONDS = 180

export interface VmService {
  /** Started now, and at each login unless `once`: a VM still being set up is nobody's yet, and a set-up cut short leaves nothing that starts with the computer. */
  on(program: VmProgram, once?: boolean): Promise<void>
  /** Started at each login from now on too, as it runs now. */
  atLogin(program: VmProgram): Promise<void>
  /** Stopped, and waited for; started at no login. */
  off(): Promise<void>
  /** Whether it runs. */
  runs(): Promise<boolean>
}

export const VM_UNIT = 'openagent-vm.service'

/** The service on Linux: systemd's, of the person's own. A stop is told to Lima alone (`KillMode=mixed`), which stops the VM's Linux before its QEMU ends. */
export function vmUnit({ command, env }: VmProgram): string {
  return `[Unit]
Description=OpenAgent's virtual machine, which your agents run in

[Service]
ExecStart=${command.map(word => unitWord(word, { exec: true })).join(' ')}
${Object.entries(env)
  .map(([name, value]) => `Environment=${unitWord(`${name}=${value}`)}`)
  .join('\n')}
Restart=on-failure
RestartSec=5
KillMode=mixed
TimeoutStopSec=${STOP_SECONDS}

[Install]
WantedBy=default.target
`
}

/** Where systemd reads the person's services, whatever the terminal's variables say. */
const unitFile = () => join(homedir(), '.config', 'systemd', 'user', VM_UNIT)
const user = (...args: string[]) => run('systemctl', ['--user', ...args])

const linux: VmService = {
  async on(program, once = false) {
    await mkdir(dirname(unitFile()), { recursive: true })
    await writeFile(unitFile(), vmUnit(program))
    await user('daemon-reload')
    if (!once) await user('enable', VM_UNIT)
    await user('restart', VM_UNIT)
  },
  async atLogin() {
    await user('enable', VM_UNIT)
  },
  async off() {
    await user('disable', '--now', VM_UNIT).catch(() => {})
    await rm(unitFile(), { force: true })
    await user('daemon-reload').catch(() => {})
  },
  runs: () => succeeds('systemctl', ['--user', 'is-active', '--quiet', VM_UNIT]),
}

export const VM_LABEL = 'build.openagent.vm'

/** The service on a Mac: a launch agent. */
export function vmPlist({ command, env, log }: VmProgram): string {
  return plist({
    Label: VM_LABEL,
    ProgramArguments: [...command],
    EnvironmentVariables: env,
    RunAtLoad: true,
    KeepAlive: { SuccessfulExit: false },
    ExitTimeOut: STOP_SECONDS,
    StandardOutPath: log,
    StandardErrorPath: log,
  })
}

const agentFile = () => join(homedir(), 'Library', 'LaunchAgents', `${VM_LABEL}.plist`)
/** The launch agent started once, beside the VM's log: launchd starts at login only those in `LaunchAgents`. */
const onceFile = (program: VmProgram) => join(dirname(program.log), `${VM_LABEL}.plist`)
const domain = () => `gui/${process.getuid?.() ?? 0}`

const mac: VmService = {
  async on(program, once = false) {
    await mac.off()
    if (!once) await mac.atLogin(program)
    const file = once ? onceFile(program) : agentFile()
    if (once) await writeFile(file, vmPlist(program))
    await run('launchctl', ['bootstrap', domain(), file])
  },
  async atLogin(program) {
    await mkdir(dirname(agentFile()), { recursive: true })
    await writeFile(agentFile(), vmPlist(program))
  },
  async off() {
    // launchd answers before what it stops has ended.
    if (await succeeds('launchctl', ['bootout', `${domain()}/${VM_LABEL}`])) {
      for (let waited = 0; waited < STOP_SECONDS && (await mac.runs()); waited++) await new Promise(resolve => setTimeout(resolve, 1000))
    }
    await rm(agentFile(), { force: true })
  },
  runs: () => succeeds('launchctl', ['print', `${domain()}/${VM_LABEL}`]),
}

/** The service of this kind of computer. */
export const vmService: VmService = process.platform === 'darwin' ? mac : linux
