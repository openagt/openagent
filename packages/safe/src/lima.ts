import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { VM, vmPlaces, type VmPlaces } from './places.js'
import type { VmSize } from './size.js'

// Lima (https://lima-vm.io), which runs the VM: its own release, downloaded once, checked against
// the hash of it written here, and kept in the VM's folder, so nothing of it is put on the computer
// and a Lima the person uses is left alone.

const VERSION = '2.3.1'
/** The release for each computer, by platform and processor: its name's end, and its sha256 (the release's SHA256SUMS). */
const RELEASES: Record<string, { name: string; sha256: string }> = {
  'darwin-arm64': { name: 'Darwin-arm64', sha256: '79d2b6c357cfd1c4a93ead440d7f545c5b5e159d1c2090c4a2b418cfa4198bc1' },
  'darwin-x64': { name: 'Darwin-x86_64', sha256: '56a2c9f6a78267d333ebd48da3e254898dc5dce81eb16757e8908404de909baf' },
  'linux-arm64': { name: 'Linux-aarch64', sha256: '95860913c46c8e6be92c56fa12e878fd81d37f072edae4456bde10433146e1fc' },
  'linux-x64': { name: 'Linux-x86_64', sha256: '7689effbf7725295236084c620d8f6c53e3a5a8d262f14c92fd2e19459e51f13' },
}

/** Lima's release for this computer; none where it has none. */
export function limaRelease(platform: string = process.platform, arch: string = process.arch): { url: string; sha256: string } | undefined {
  const release = RELEASES[`${platform}-${arch}`]
  return release && { url: `https://github.com/lima-vm/lima/releases/download/v${VERSION}/lima-${VERSION}-${release.name}.tar.gz`, sha256: release.sha256 }
}

/** Lima in the VM's folder, downloaded when it is not there: unpacked beside its place and moved there, so it is there whole or not at all. */
export async function fetchLima(places: VmPlaces, release: { url: string; sha256: string } | undefined = limaRelease()): Promise<void> {
  if (existsSync(limactl(places))) return
  if (!release) throw new Error(`Lima, which runs the VM, has no version for this computer (${process.platform} ${process.arch})`)
  await mkdir(places.folder, { recursive: true, mode: 0o700 })
  const next = await mkdtemp(join(places.folder, 'lima-'))
  try {
    const archive = join(next, 'lima.tar.gz')
    const answered = await fetch(release.url).catch(() => {
      throw new Error('Could not download Lima, which runs the VM: GitHub did not answer. Is this computer online? Try again.')
    })
    if (!answered.ok || !answered.body) throw new Error(`Could not download Lima, which runs the VM: GitHub answered ${answered.status} for ${release.url}`)
    await pipeline(Readable.fromWeb(answered.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(archive))
    const hash = createHash('sha256')
    await pipeline(createReadStream(archive), hash)
    if (hash.digest('hex') !== release.sha256) throw new Error(`The file downloaded from ${release.url} is not Lima ${VERSION}: its checksum does not match`)
    const unpacked = join(next, 'lima')
    await mkdir(unpacked)
    await new Promise<void>((resolve, reject) => execFile('tar', ['-xzf', archive, '-C', unpacked], (err, _out, said) => (err ? reject(new Error(String(said).trim() || err.message)) : resolve())))
    await rm(places.lima, { recursive: true, force: true })
    await rename(unpacked, places.lima)
  } finally {
    await rm(next, { recursive: true, force: true })
  }
}

export function limactl(places: VmPlaces): string {
  return join(places.lima, 'bin', 'limactl')
}

/** The variables Lima runs with: the computer's `PATH` (it starts `ssh` and QEMU's programs), its folders, and on Linux the QEMU it starts. */
export function limaEnv(places: VmPlaces, env: NodeJS.ProcessEnv = process.env): { [name: string]: string } {
  return {
    PATH: [...new Set([...(env.PATH ?? '').split(':').filter(Boolean), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':'),
    HOME: env.HOME ?? '',
    LIMA_HOME: places.limaHome,
    ...(process.platform === 'linux' ? { XDG_CACHE_HOME: places.cache, [process.arch === 'arm64' ? 'QEMU_SYSTEM_AARCH64' : 'QEMU_SYSTEM_X86_64']: places.qemu } : {}),
  }
}

/** Run Lima to its end, `input` on its standard input; what it printed, or its last line for why it failed. */
export function lima(args: readonly string[], { input, timeoutMs = 60_000, places = vmPlaces() }: { input?: string; timeoutMs?: number; places?: VmPlaces } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(limactl(places), ['--tty=false', ...args], { env: limaEnv(places), stdio: ['pipe', 'pipe', 'pipe'], timeout: timeoutMs })
    let out = ''
    let said = ''
    child.stdout.on('data', chunk => (out += String(chunk)))
    child.stderr.on('data', chunk => (said += String(chunk)))
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
    child.on('error', reject)
    child.on('close', (code, signal) => (code === 0 ? resolve(out) : reject(new Error(signal ? `OpenAgent stopped waiting after ${minutes(timeoutMs)}` : lastSaid(said) || lastSaid(out) || `limactl ${args[0]} failed`))))
  })
}

function minutes(ms: number): string {
  const count = Math.round(ms / 60_000)
  return `${count} minute${count === 1 ? '' : 's'}`
}

/** The last line a program said, out of Lima's own way of saying it (`time=… level=fatal msg="…"`). */
export function lastSaid(text: string): string {
  const line = text.trim().split('\n').at(-1)?.trim() ?? ''
  const quoted = /\bmsg=("(?:[^"\\]|\\.)*")/.exec(line)?.[1]
  try {
    return quoted === undefined ? line : (JSON.parse(quoted) as string)
  } catch {
    return line
  }
}

/** The VM as Lima has it: whether it runs, and its size; none when there is none. */
export interface LimaVm {
  running: boolean
  size: VmSize
}

const GIB = 1024 ** 3

/** The VM as `limactl list --json` says it, a line for each. */
export function vmIn(listed: string): LimaVm | undefined {
  for (const line of listed.split('\n').filter(Boolean)) {
    const { name, status, cpus, memory, disk } = JSON.parse(line) as { name?: unknown; status?: unknown; cpus?: unknown; memory?: unknown; disk?: unknown }
    if (name !== VM) continue
    const gib = (bytes: unknown) => Math.round(Number(bytes) / GIB)
    return { running: status === 'Running', size: { cpus: Number(cpus), memory: gib(memory), disk: gib(disk) } }
  }
  return undefined
}

/** The VM as Lima has it now; none when there is none, or no Lima. */
export async function readVm(places: VmPlaces = vmPlaces()): Promise<LimaVm | undefined> {
  return existsSync(limactl(places)) ? vmIn(await lima(['list', '--format', 'json'], { places })) : undefined
}

/** Make the VM from its template, its Linux downloaded first when it is not there: not started yet. */
export async function createVm(template: string, places: VmPlaces = vmPlaces()): Promise<void> {
  await writeFile(places.template, template)
  await lima(['create', '--name', VM, places.template], { places, timeoutMs: 60 * 60_000 })
}

/** Run a shell script in the VM, as its own user: what it printed. */
export function inVm(script: string, { timeoutMs = 60_000, places = vmPlaces() }: { timeoutMs?: number; places?: VmPlaces } = {}): Promise<string> {
  return lima(['shell', '--workdir', '/', VM, 'bash', '-s'], { input: script, timeoutMs, places })
}
