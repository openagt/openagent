import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CERTIFICATE_FILE, KEY_FILE, secureAddressDir } from '@openagt/local-data/secure-address'
import { adminInstall, adminUninstall } from './install.js'
import { OLD_NAME, certificateStores, hasHostsLine, linuxForwarding, macForwarding, packagesLeft, removeHostsLine, removeOldCertificate, type OldForwarding } from './old-forwarding.js'
import { quoted } from './run.js'

const sh = (script: string) => execFileSync('/bin/sh', ['-c', script], { encoding: 'utf8' })

/** The hosts line an earlier install wrote. */
const LINE = '127.0.0.42 openagent.build # OpenAgent\n'

async function inFolder(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'old-forwarding-'))
  try {
    await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("an earlier install's hosts line is found and taken off, the rest left as it was, a link kept a link", () =>
  inFolder(async dir => {
    const real = join(dir, 'real-hosts')
    const hosts = join(dir, 'hosts')
    assert.equal(await hasHostsLine(hosts), false)
    await writeFile(real, `127.0.0.1 localhost\n${LINE}127.0.1.1 box\n`)
    await symlink(real, hosts)
    assert.equal(await hasHostsLine(hosts), true)
    sh(removeHostsLine(hosts))
    assert.equal(await hasHostsLine(hosts), false)
    assert.equal(await readFile(real, 'utf8'), '127.0.0.1 localhost\n127.0.1.1 box\n')
    assert.equal(sh(`[ -L ${quoted(hosts)} ] && echo link`), 'link\n')
    // Nothing to take off: the file is left alone.
    sh(removeHostsLine(hosts))
    assert.equal(await readFile(real, 'utf8'), '127.0.0.1 localhost\n127.0.1.1 box\n')
  }))

test('only the certificate made for openagent.build is taken off, with the trust in it; one for another name stays', () =>
  inFolder(async dir => {
    const env = { XDG_CONFIG_HOME: dir }
    const kept = secureAddressDir(env)
    const untrusted: string[] = []
    const forwarding: OldForwarding = { ...linuxForwarding, untrust: async certFile => void untrusted.push(certFile) }
    const io = { out: () => {}, err: () => {} }
    const keep = async (name: string): Promise<void> => {
      await mkdir(kept, { recursive: true })
      const files = ['-keyout', join(kept, KEY_FILE), '-out', join(kept, CERTIFICATE_FILE)]
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', ...files, '-days', '30', '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`], { stdio: 'ignore' })
    }
    await removeOldCertificate(forwarding, io, env)
    await keep('box.tailnet.test')
    await removeOldCertificate(forwarding, io, env)
    assert.ok(existsSync(join(kept, KEY_FILE)))
    assert.deepEqual(untrusted, [])
    await keep(OLD_NAME)
    await removeOldCertificate(forwarding, io, env)
    assert.equal(existsSync(kept), false)
    assert.deepEqual(untrusted, [join(kept, CERTIFICATE_FILE)])
  }))

test('the administrator steps are whole shell scripts, and take off an earlier install’s parts only where there are some', () => {
  const launcher = { node: '/usr/local/bin/node', dashboard: "/Users/o'neil/Library/Application Support/OpenAgent/node_modules/@openagt/dashboard/dist/bin.js" }
  for (const forwarding of [macForwarding, linuxForwarding]) {
    for (const old of [true, false]) {
      const steps = [adminInstall(launcher, forwarding, old), adminUninstall(forwarding, old)]
      for (const { says, script } of steps) {
        sh(`/bin/sh -n -c ${quoted(script)}`)
        assert.equal(script.includes(forwarding.removeScript), old)
        assert.equal(says.includes(OLD_NAME), old)
      }
      assert.match(steps[0]!.script, /^mv -f '\/usr\/local\/bin\/openagent.openagent' '\/usr\/local\/bin\/openagent'$/m)
      assert.match(steps[1]!.script, /then rm -f '\/usr\/local\/bin\/openagent'; fi/)
    }
  }
})

test('the browsers’ certificate stores: Chrome’s and each Firefox profile’s, wherever Firefox came from', () =>
  inFolder(async home => {
    const store = async (dir: string) => (await mkdir(dir, { recursive: true }), writeFile(join(dir, 'cert9.db'), ''), dir)
    const firefox = await store(join(home, '.mozilla', 'firefox', 'abc.default-release'))
    const snap = await store(join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox', 'def.default'))
    // A folder with no store in it is no profile, and a Chrome never opened has none.
    await mkdir(join(home, '.mozilla', 'firefox', 'Crash Reports'), { recursive: true })
    assert.deepEqual(await certificateStores(home), [firefox, snap])
    const chrome = await store(join(home, '.pki', 'nssdb'))
    assert.deepEqual(await certificateStores(home), [chrome, firefox, snap])
  }))

test('the uninstall names the packages an earlier install put on the computer, and how to take them off', () =>
  inFolder(async app => {
    assert.equal(await packagesLeft(app), undefined)
    await writeFile(join(app, 'packages.json'), JSON.stringify({ manager: 'apt-get', packages: ['libnss3-tools', 'nftables'] }))
    assert.equal(await packagesLeft(app), 'libnss3-tools, nftables stay installed, as other programs may use them: `sudo apt-get remove libnss3-tools nftables` takes them off.')
  }))
