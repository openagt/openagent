import { VM_ADDRESS } from '@openagt/hooks'
import type { VmSize } from './size.js'

// What the VM is made from, as Lima reads it (its template, YAML, of which JSON is a part): a plain
// Linux that shares nothing with its computer but its internet.

/** The VM's own address, its way out, and its DNS server, on the network between it and its computer: Lima's own numbers, which the VM's side of Lima takes as given. */
export const NETWORK = { vm: '192.168.5.15', gateway: '192.168.5.2', dns: '192.168.5.3' }

/** The VM's Linux: an image of Ubuntu's, which Lima downloads and checks by the hash it has of it. */
const IMAGE = 'template:_images/ubuntu-26.04'

/** The template of a VM of `size` on `platform`. */
export function vmTemplate(size: VmSize, platform: NodeJS.Platform): string {
  const everyPort = { guestIP: '0.0.0.0', guestIPMustBeZero: false, proto: 'tcp' }
  return `${JSON.stringify(
    {
      base: [IMAGE],
      cpus: size.cpus,
      memory: `${size.memory}GiB`,
      disk: `${size.disk}GiB`,
      // Nothing of the computer's is in the VM: no folder, no SSH agent, no proxy's password from its environment.
      mounts: [],
      ssh: { loadDotSSHPubKeys: false, forwardAgent: false, forwardX11: false },
      propagateProxyEnv: false,
      containerd: { system: false, user: false },
      // Every port a program listens on in the VM is at the VM's address on the computer, and none at `localhost`,
      // whose pages' cookies a page of the VM's would be sent. The first 1024 are the administrator's to give there.
      portForwards: [
        { ...everyPort, guestPortRange: [1, 1023], ignore: true },
        { ...everyPort, guestPortRange: [1024, 65535], hostPortRange: [1024, 65535], hostIP: VM_ADDRESS },
        // Lima's own last rule forwards what is left to `localhost`: nothing is left.
        { ...everyPort, proto: 'any', ignore: true },
      ],
      ...(platform === 'darwin'
        ? // Apple's own virtualization. The VM's network is kept from what listens on the Mac's `localhost`.
          { vmType: 'vz', networkOpts: { hostLoopback: false } }
        : // QEMU, whose network is replaced for the same (`network.ts`): the VM asks its DNS server by its address there.
          { vmType: 'qemu', firmware: { legacyBIOS: true }, hostResolver: { enabled: false }, dns: [NETWORK.dns] }),
    },
    null,
    2,
  )}\n`
}
