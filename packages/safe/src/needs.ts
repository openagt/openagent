import { accessSync, constants, existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { installPackagesScript, installed, packageManager, plist, quoted, succeeds, type PackageManager } from '@openagt/install'
import { VM_ADDRESS } from './address.js'

// What running a VM needs of a computer, put there by one script as the administrator: on Linux,
// QEMU and the rest; on a Mac, which has Apple's own virtualization, only the VM's address.

/** The programs the VM runs on, and the package that has each, by package manager and processor. */
type Packages = Record<PackageManager, string>
const PROGRAMS: Record<string, { x64: Packages; arm64: Packages }> = {
  qemu: {
    x64: { 'apt-get': 'qemu-system-x86', dnf: 'qemu-system-x86', pacman: 'qemu-system-x86', zypper: 'qemu-x86' },
    arm64: { 'apt-get': 'qemu-system-arm', dnf: 'qemu-system-aarch64', pacman: 'qemu-system-aarch64', zypper: 'qemu-arm' },
  },
  'qemu-img': both({ 'apt-get': 'qemu-utils', dnf: 'qemu-img', pacman: 'qemu-img', zypper: 'qemu-tools' }),
  passt: both({ 'apt-get': 'passt', dnf: 'passt', pacman: 'passt', zypper: 'passt' }),
  ssh: both({ 'apt-get': 'openssh-client', dnf: 'openssh-clients', pacman: 'openssh', zypper: 'openssh-clients' }),
}

function both(packages: Packages): { x64: Packages; arm64: Packages } {
  return { x64: packages, arm64: packages }
}

/** An arm64 VM starts with UEFI, whose file comes in a package of its own and is no program: the one place each system keeps it. */
const UEFI = { files: ['/usr/share/AAVMF/AAVMF_CODE.fd', '/usr/share/qemu-efi-aarch64/QEMU_EFI.fd', '/usr/share/edk2/aarch64/QEMU_EFI.fd', '/usr/share/qemu/aavmf-aarch64-code.bin'], packages: { 'apt-get': 'qemu-efi-aarch64', dnf: 'edk2-aarch64', pacman: 'edk2-aarch64', zypper: 'qemu-uefi-aarch64' } satisfies Packages }

/** QEMU's command for this computer's processor, which runs a VM of the same. */
export const QEMU = process.arch === 'arm64' ? 'qemu-system-aarch64' : 'qemu-system-x86_64'

const KVM = '/dev/kvm'

/** What this computer lacks to run a VM, and the script that puts it there, as the administrator; none when it lacks nothing. */
export interface Needs {
  /** In a few words each, for the person to read before they give their password. */
  words: string[]
  script: string
}

/**
 * What a Linux computer lacks; throws, in words, where it cannot run a VM or no package manager
 * this knows can bring what is missing.
 */
export async function linuxNeeds(env: NodeJS.ProcessEnv = process.env): Promise<Needs | undefined> {
  if (!existsSync(KVM)) throw new Error('This computer cannot run a VM: its processor has no virtualization, or it is switched off in its BIOS or UEFI settings.')
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const missing: Packages[] = []
  for (const [program, packages] of Object.entries(PROGRAMS)) if (!(await installed(program === 'qemu' ? QEMU : program, env.PATH))) missing.push(packages[arch])
  if (arch === 'arm64' && !UEFI.files.some(file => existsSync(file))) missing.push(UEFI.packages)
  const manager = missing.length > 0 ? await packageManager(env) : undefined
  if (missing.length > 0 && manager === undefined) throw new Error(`Install ${missing.map(packages => packages['apt-get']).join(', ')} (as Debian names them), then try again.`)
  const names = missing.map(packages => packages[manager!])
  const kvm = !mayUseKvm()
  if (names.length === 0 && !kvm) return undefined
  return {
    words: [...(names.length > 0 ? [`install ${names.join(', ')}`] : []), ...(kvm ? ['let your user run VMs'] : [])],
    script: needsScript(names, manager, kvm ? userInfo().username : undefined),
  }
}

/** The script of {@link Needs}: the packages, and the right to run VMs, now and after the next start of the computer. */
export function needsScript(packages: string[], manager: PackageManager | undefined, kvmUser: string | undefined): string {
  return [
    'set -e',
    ...(packages.length > 0 && manager ? [installPackagesScript(manager, packages).trimEnd()] : []),
    // The group counts from the person's next login on: until then, the device itself is given to them.
    ...(kvmUser !== undefined ? [`if getent group kvm >/dev/null; then usermod -aG kvm ${quoted(kvmUser)}; fi`, `setfacl -m ${quoted(`u:${kvmUser}:rw`)} ${KVM} 2>/dev/null || chown ${quoted(kvmUser)} ${KVM}`] : []),
    '',
  ].join('\n')
}

function mayUseKvm(): boolean {
  try {
    accessSync(KVM, constants.R_OK | constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** What gives a Mac the VM's address at each of its starts: a launch daemon, the system's. A Mac has only `127.0.0.1` of its own until told more. */
export const ADDRESS_LABEL = 'build.openagent.vm-address'
export const ADDRESS_PLIST = `/Library/LaunchDaemons/${ADDRESS_LABEL}.plist`

/** What a Mac lacks: the VM's address, from now on and at each of its starts. */
export async function macNeeds(): Promise<Needs | undefined> {
  if (existsSync(ADDRESS_PLIST) && (await succeeds('/bin/sh', ['-c', `/sbin/ifconfig lo0 | grep -q 'inet ${VM_ADDRESS} '`]))) return undefined
  return { words: [`give this Mac the VM's address, ${VM_ADDRESS}`], script: macAddressScript() }
}

/** The script of {@link macNeeds}: the launch daemon, and the address now. */
export function macAddressScript(): string {
  return `set -e
printf '%s' ${quoted(plist({ Label: ADDRESS_LABEL, ProgramArguments: ['/sbin/ifconfig', 'lo0', 'alias', VM_ADDRESS, 'up'], RunAtLoad: true }))} > ${ADDRESS_PLIST}
chown root:wheel ${ADDRESS_PLIST}
chmod 644 ${ADDRESS_PLIST}
launchctl bootout system/${ADDRESS_LABEL} 2>/dev/null || true
launchctl bootstrap system ${ADDRESS_PLIST}
/sbin/ifconfig lo0 alias ${VM_ADDRESS} up
`
}

/** What {@link macAddressScript} put on a Mac, taken off: by `openagent --uninstall`. */
export function macAddressRemoval(): string {
  return `launchctl bootout system/${ADDRESS_LABEL} 2>/dev/null || true
/sbin/ifconfig lo0 -alias ${VM_ADDRESS} 2>/dev/null || true
rm -f ${ADDRESS_PLIST}
`
}
