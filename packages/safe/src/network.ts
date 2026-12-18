import { quoted } from '@openagt/install'
import { NETWORK } from './template.js'

// The VM's network on Linux. QEMU's own answers the VM at an address that is the computer's
// `localhost`: every program that listens there alone, thinking only this computer's person
// reaches it (a database, a dev server, this OpenAgent), would answer the VM's agents. Lima starts
// QEMU with no other and lets nobody choose, but starts the QEMU it is told (`QEMU_SYSTEM_X86_64`):
// this script, which puts passt in the place of QEMU's network, told to give the VM no such
// address, and then is QEMU.

/** What passt is started with, beside its socket: the addresses Lima's side in the VM takes as given, its port for SSH, and no way to the computer itself. */
export function passtArgs(sshPort: string): string[] {
  return [
    // It ends with the VM, and runs behind it.
    '--one-off',
    '--quiet',
    // The computer's `localhost` is at no address of the VM's network.
    '--no-map-gw',
    '--ipv4-only',
    ...['--address', NETWORK.vm, '--netmask', '24', '--gateway', NETWORK.gateway],
    // Names alone are asked of the computer, through its own DNS server, which often listens on its `localhost`.
    ...['--dns-forward', NETWORK.dns, '--dns', NETWORK.dns],
    // Lima reaches the VM by SSH, on this computer alone.
    ...['--tcp-ports', `127.0.0.1/${sshPort}:22`, '--udp-ports', 'none'],
  ]
}

/**
 * The script started as QEMU: `qemu` with its own network replaced by `passt`'s. Started to say
 * what it can do (Lima asks its version and devices), it is `qemu` as it is. A network it does not
 * know how to replace ends it: the VM never runs on QEMU's own.
 */
export function qemuScript(programs: { qemu: string; passt: string }): string {
  return `#!/bin/sh
# Put here by OpenAgent: QEMU for its VM, on a network that does not reach this computer's localhost.
set -eu
for arg in "$@"; do
  shift
  case $arg in
    user,*)
      port=$(printf '%s' "$arg" | sed -n 's/^user,id=net0,.*hostfwd=tcp:127\\.0\\.0\\.1:\\([0-9][0-9]*\\)-:22.*$/\\1/p')
      if [ -z "$port" ]; then echo "OpenAgent does not know this network of QEMU's, and starts no VM on it: $arg" >&2; exit 1; fi
      socket=$(dirname "$0")/network-$port.sock
      rm -f "$socket"
      ${quoted(programs.passt)} --socket "$socket" ${passtArgs('"$port"').map(arg => (arg.includes('"$port"') ? arg : quoted(arg))).join(' ')} >&2
      arg="stream,id=net0,server=off,addr.type=unix,addr.path=$socket"
      ;;
  esac
  set -- "$@" "$arg"
done
exec ${quoted(programs.qemu)} "$@"
`
}
