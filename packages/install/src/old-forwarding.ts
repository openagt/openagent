import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CERTIFICATE_FILE, certificateNames, secureAddressDir } from '@openagt/local-data/secure-address'
import { PACKAGE_MANAGERS, type PackageManager } from './packages.js'
import type { InstallIO } from './platform.js'
import { quoted, run } from './run.js'

/**
 * A migration, to delete once the team's computers are clean: what an install before #2842 put on a
 * computer so that it answered `openagent.build` itself (a hosts line, a rule for port 443, and a
 * certificate the browsers trust), taken off by the install run again and by the uninstall.
 */

/** The name those installs pointed at the computer. */
export const OLD_NAME = 'openagent.build'
/** The address of the computer's own they pointed it at. */
const OLD_LOOPBACK = '127.0.0.42'
/** The end of their hosts line. */
const HOSTS_MARK = '# OpenAgent'

/** What one kind of computer still has of it, and how it is taken off. */
export interface OldForwarding {
  /** Whether any part only the administrator can take off is on this computer. */
  inPlace(): Promise<boolean>
  /** The shell lines that take those parts off, as the administrator, whichever of them are there. */
  removeScript: string
  /** The browsers made to stop trusting the certificate in `certFile`. */
  untrust(certFile: string, io: InstallIO, env: NodeJS.ProcessEnv): Promise<void>
}

/** Whether the hosts file `file` holds the line: a file that cannot be read holds none. */
export async function hasHostsLine(file: string): Promise<boolean> {
  const text = await readFile(file, 'utf8').catch(() => '')
  return text.split('\n').some(line => line.trimEnd().endsWith(` ${HOSTS_MARK}`))
}

/**
 * Shell lines that take the line out of the hosts file `file`, and leave the rest as it was. The
 * file is written over, not replaced, so it keeps its owner, its permissions and a link that
 * points at it.
 */
export function removeHostsLine(file: string): string {
  const kept = quoted(`${file}.openagent`)
  return `if grep -q ${quoted(` ${HOSTS_MARK}$`)} ${quoted(file)}; then sed ${quoted(`/ ${HOSTS_MARK}$/d`)} ${quoted(file)} > ${kept} && cat ${kept} > ${quoted(file)} && rm ${kept}; fi`
}

/** Whether the certificate kept on this computer is the one made for {@link OLD_NAME}: never one the person put there for another name. */
export async function hasOldCertificate(env: NodeJS.ProcessEnv): Promise<boolean> {
  const pem = await readFile(join(secureAddressDir(env), CERTIFICATE_FILE), 'utf8').catch(() => undefined)
  if (pem === undefined) return false
  try {
    return certificateNames(new X509Certificate(pem).subjectAltName).includes(OLD_NAME)
  } catch {
    return false
  }
}

/** The certificate made for {@link OLD_NAME} taken off with its key, and the browsers' trust in it; any other is left. */
export async function removeOldCertificate(forwarding: OldForwarding, io: InstallIO, env: NodeJS.ProcessEnv): Promise<void> {
  if (!(await hasOldCertificate(env))) return
  const dir = secureAddressDir(env)
  await forwarding.untrust(join(dir, CERTIFICATE_FILE), io, env)
  await rm(dir, { recursive: true, force: true })
}

// On a Mac.

const PORT_LABEL = 'build.openagent.port'
const PORT_PLIST = `/Library/LaunchDaemons/${PORT_LABEL}.plist`

export const macForwarding: OldForwarding = {
  inPlace: async () => (await hasHostsLine('/etc/hosts')) || existsSync(PORT_PLIST),
  removeScript: `${removeHostsLine('/etc/hosts')}
launchctl bootout system/${PORT_LABEL} 2>/dev/null || true
/sbin/pfctl -a com.apple/openagent -F all 2>/dev/null || true
/sbin/ifconfig lo0 -alias ${OLD_LOOPBACK} 2>/dev/null || true
rm -f /etc/pf.anchors/build.openagent ${PORT_PLIST}
dscacheutil -flushcache || true
killall -HUP mDNSResponder 2>/dev/null || true`,
  async untrust(certFile, io, env) {
    io.out('◆ macOS asks for your password to stop trusting the certificate an earlier install made.')
    await run('security', ['remove-trusted-cert', certFile]).catch(() => {})
    const sha1 = new X509Certificate(await readFile(certFile)).fingerprint.replaceAll(':', '')
    await run('security', ['delete-certificate', '-Z', sha1, join(env.HOME || homedir(), 'Library', 'Keychains', 'login.keychain-db')]).catch(() => {})
  },
}

// On Linux.

const PORT_UNIT = 'openagent-port.service'
const PORT_UNIT_FILE = `/etc/systemd/system/${PORT_UNIT}`
/** The certificate in the system's own store of trusted ones, Debian's and Ubuntu's. */
const SYSTEM_CERTIFICATE = `/usr/local/share/ca-certificates/${OLD_NAME}.crt`
/** The certificate's name in the browsers' certificate stores. */
const NSS_NICKNAME = `OpenAgent (${OLD_NAME})`

export const linuxForwarding: OldForwarding = {
  inPlace: async () => (await hasHostsLine('/etc/hosts')) || existsSync(PORT_UNIT_FILE) || existsSync(SYSTEM_CERTIFICATE),
  // Stopped, the service takes its port rule off itself.
  removeScript: `${removeHostsLine('/etc/hosts')}
systemctl disable --now ${PORT_UNIT} 2>/dev/null || true
rm -f ${PORT_UNIT_FILE}
systemctl daemon-reload
if [ -e ${SYSTEM_CERTIFICATE} ]; then rm -f ${SYSTEM_CERTIFICATE}; update-ca-certificates >/dev/null 2>&1 || true; fi`,
  async untrust(_certFile, _io, env) {
    for (const store of await certificateStores(env.HOME || homedir())) {
      await run('certutil', ['-D', '-d', `sql:${store}`, '-n', NSS_NICKNAME]).catch(() => {})
    }
  },
}

/**
 * The browsers' certificate stores in `home`: Chrome's and Chromium's, which they share, the one
 * of Chromium installed as a snap, and one per Firefox profile, wherever Firefox was installed from.
 */
export async function certificateStores(home: string): Promise<string[]> {
  const firefoxes = [
    join(home, '.mozilla', 'firefox'),
    join(home, '.config', 'mozilla', 'firefox'),
    join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'),
    join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'),
  ]
  const candidates = [join(home, '.pki', 'nssdb'), join(home, 'snap', 'chromium', 'current', '.pki', 'nssdb')]
  for (const folder of firefoxes) {
    const profiles = await readdir(folder, { withFileTypes: true }).catch(() => [])
    candidates.push(...profiles.filter(entry => entry.isDirectory()).map(entry => join(folder, entry.name)))
  }
  return candidates.filter(store => existsSync(join(store, 'cert9.db')))
}

/**
 * What the uninstall says of the packages those installs put on a Linux computer (`certutil`'s,
 * `nft`'s), listed in OpenAgent's folder `app`: they stay, as other programs may use them.
 */
export async function packagesLeft(app: string): Promise<string | undefined> {
  const text = await readFile(join(app, 'packages.json'), 'utf8').catch(() => undefined)
  if (text === undefined) return undefined
  const { manager, packages } = JSON.parse(text) as { manager: PackageManager; packages: string[] }
  const one = packages.length === 1
  return `${packages.join(', ')} ${one ? 'stays' : 'stay'} installed, as other programs may use ${one ? 'it' : 'them'}: \`sudo ${PACKAGE_MANAGERS[manager].remove} ${packages.join(' ')}\` takes ${one ? 'it' : 'them'} off.`
}
