import { accessSync, constants, existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { installPackagesScript, installed, packageManager, quoted, type PackageManager } from '@openagt/install'

// What running a VM needs of a Linux computer, put there by one script as the administrator. A Mac
// has it all: Apple's own virtualization, and Lima.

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
