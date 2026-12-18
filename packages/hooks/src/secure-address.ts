import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The dashboard's secure address: the name of a certificate kept on this computer, such as its
 * Tailscale name (`experiment.tail928322.ts.net`), with one Let's Encrypt made for it.
 *
 * A person puts the certificate here; the dashboard only reads it. With one here, it also answers
 * over HTTPS on {@link SECURE_PORT}, to whatever answers the name on port 443 and passes it on
 * (Tailscale Serve).
 */

/** The address of the dashboard on the computer it runs on: each reader's own. */
export const LOCAL_ADDRESS = 'http://localhost:4200'

/** The port the secure address is answered on, on this computer's own address only. */
export const SECURE_PORT = 4243

export const KEY_FILE = 'key.pem'
export const CERTIFICATE_FILE = 'cert.pem'

/**
 * The folder the key and the certificate are kept in: `$XDG_CONFIG_HOME/openagent-address` when
 * that is set, else `~/.openagent-address`, beside the registry file. Not in the personal folder
 * `~/.openagent`, which a person may copy elsewhere: the key never leaves this computer.
 */
export function secureAddressDir(env: NodeJS.ProcessEnv): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'openagent-address')
  return join(env.HOME ?? '', '.openagent-address')
}

/** The name, and the key and certificate a TLS server takes. */
export interface SecureAddress {
  name: string
  key: string
  cert: string
}

/**
 * The secure address kept on this computer, or `undefined` when there is none. The name is read
 * off the certificate, so the two can never disagree.
 */
export async function readSecureAddress(env: NodeJS.ProcessEnv): Promise<SecureAddress | undefined> {
  const dir = secureAddressDir(env)
  const read = (file: string) => readFile(join(dir, file), 'utf8').catch(err => ((err as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : Promise.reject(err)))
  const [key, cert] = await Promise.all([read(KEY_FILE), read(CERTIFICATE_FILE)])
  if (key === undefined || cert === undefined) return undefined
  const name = certificateNames(new X509Certificate(cert).subjectAltName)[0]
  if (name === undefined) throw new Error(`the certificate in ${dir} names no address`)
  return { name, key, cert }
}

/**
 * Where people reach this computer's dashboard, for a link they follow from elsewhere (a pull
 * request's first line): its secure address, read off the certificate kept here, which is
 * this computer's network name where the dashboard is served on it (`experiment.tail928322.ts.net`
 * behind Tailscale Serve), else {@link LOCAL_ADDRESS}, which opens each reader's own dashboard.
 */
export async function dashboardUrl(env: NodeJS.ProcessEnv): Promise<string> {
  const cert = await readFile(join(secureAddressDir(env), CERTIFICATE_FILE), 'utf8').catch(() => undefined)
  let name: string | undefined
  try {
    name = cert !== undefined ? certificateNames(new X509Certificate(cert).subjectAltName)[0] : undefined
  } catch {
    // A certificate that cannot be read names nothing.
  }
  return name === undefined ? LOCAL_ADDRESS : `https://${name}`
}

/** The names a certificate's `subjectAltName` lists (`DNS:a, DNS:b`), in order. */
export function certificateNames(subjectAltName: string | undefined): string[] {
  if (!subjectAltName) return []
  return subjectAltName
    .split(', ')
    .filter(entry => entry.startsWith('DNS:'))
    .map(entry => entry.slice('DNS:'.length))
}
