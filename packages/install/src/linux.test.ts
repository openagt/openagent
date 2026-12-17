import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SECURE_PORT } from '@openagt/hooks/secure-address'
import { LOOPBACK_ADDRESS } from './address.js'
import { SYSTEM_STORE, adminInstallScript, adminUninstallScript, certificateStores, dashboardLogo, dashboardUnit, desktopEntry, portRule, portUnit, unitWord } from './linux.js'
import { installPackagesLine, installPackagesScript } from './packages.js'

test('a unit file word keeps quotes, backslashes, % and, on a command line, $ as they are', () => {
  assert.equal(unitWord('/a b/"c"\\d 100%'), '"/a b/\\"c\\"\\\\d 100%%"')
  assert.equal(unitWord('/x/$HOME', { exec: true }), '"/x/$$HOME"')
  assert.equal(unitWord('PATH=/x/$HOME'), '"PATH=/x/$HOME"')
})

test('the dashboard service runs node on the dashboard, with the terminal’s variables, again only when it fails, and a stop signals the dashboard alone', () => {
  const unit = dashboardUnit({ node: '/home/a/.nvm/node', dashboard: '/home/a/my apps/bin.js', vars: { PATH: '/home/a/bin:/usr/bin', XDG_CONFIG_HOME: '/home/a/cfg' } })
  assert.match(unit, /^ExecStart="\/home\/a\/.nvm\/node" "\/home\/a\/my apps\/bin.js"$/m)
  assert.match(unit, /^Environment="PATH=\/home\/a\/bin:\/usr\/bin"$/m)
  assert.match(unit, /^Environment="XDG_CONFIG_HOME=\/home\/a\/cfg"$/m)
  assert.match(unit, /^Restart=on-failure$/m)
  // The dashboard pauses the sessions at work before it ends (#2452): systemd's default would end their processes with it.
  assert.match(unit, /^KillMode=mixed$/m)
  assert.match(unit, /^WantedBy=default.target$/m)
})

test('the menu’s entry opens the address with the dashboard’s logo, in no terminal', () => {
  const entry = desktopEntry('/home/a/my apps/logo.svg')
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\nName=OpenAgent\n/)
  assert.match(entry, /^Exec=xdg-open https:\/\/openagent.build$/m)
  assert.match(entry, /^Icon=\/home\/a\/my apps\/logo.svg$/m)
  assert.match(entry, /^Terminal=false$/m)
})

test('the logo is the colored one in the @openagt/ui the dashboard runs with', async () => {
  const app = await realpath(await mkdtemp(join(tmpdir(), 'install-app-')))
  try {
    const ui = join(app, 'node_modules', '@openagt', 'ui')
    await mkdir(ui, { recursive: true })
    await writeFile(join(ui, 'package.json'), JSON.stringify({ name: '@openagt/ui', exports: { './package.json': './package.json' } }))
    assert.equal(dashboardLogo(join(app, 'node_modules', '@openagt', 'dashboard', 'dist', 'bin.js')), join(ui, 'dist', 'dashboard-bundle', 'logo.svg'))
  } finally {
    await rm(app, { recursive: true, force: true })
  }
})

test('the port rule touches the address alone, in a table of its own, and loads again after the firewall’s', () => {
  assert.equal(
    portRule(),
    `add table ip openagent; flush table ip openagent; add chain ip openagent output { type nat hook output priority -100 ; }; add rule ip openagent output ip daddr ${LOOPBACK_ADDRESS} tcp dport 443 redirect to :${SECURE_PORT}; add rule ip openagent output ip daddr ${LOOPBACK_ADDRESS} tcp dport 80 dnat to ${LOOPBACK_ADDRESS}:4200`,
  )
  const unit = portUnit()
  assert.match(unit, new RegExp(`^ExecStart=nft "add table ip openagent; .*redirect to :${SECURE_PORT}; .* dnat to ${LOOPBACK_ADDRESS}:4200"$`, 'm'))
  assert.match(unit, /^ExecStop=nft "delete table ip openagent"$/m)
  assert.match(unit, /^After=nftables.service firewalld.service$/m)
  assert.match(unit, /^PartOf=nftables.service$/m)
  assert.match(unit, /^WantedBy=multi-user.target nftables.service$/m)
})

test('the administrator scripts are whole shell scripts, with the system store where the computer has one, and the openagent command', () => {
  const store = SYSTEM_STORE
  const launcher = { node: '/home/a/.nvm/node', dashboard: '/home/a/.local/share/openagent/node_modules/@openagt/dashboard/dist/bin.js' }
  for (const script of [adminInstallScript("/home/o'neil/cert.pem", store, launcher), adminInstallScript('/c.pem', undefined, launcher), adminUninstallScript(store), adminUninstallScript(undefined)]) {
    execFileSync('/bin/sh', ['-n', '-c', script])
  }
  assert.match(adminInstallScript("/home/o'neil/cert.pem", store, launcher), /^install -m 644 '\/home\/o'\\''neil\/cert.pem' '\/usr\/local\/share\/ca-certificates\/openagent.build.crt'\nupdate-ca-certificates >\/dev\/null 2>&1$/m)
  assert.doesNotMatch(adminInstallScript('/c.pem', undefined, launcher), /ca-certificates|update-ca/)
  assert.match(adminUninstallScript(store), /rm -f '\/usr\/local\/share\/ca-certificates\/openagent.build.crt'; update-ca-certificates/)
  assert.match(adminInstallScript('/c.pem', undefined, launcher), /^mv -f '\/usr\/local\/bin\/openagent.openagent' '\/usr\/local\/bin\/openagent'$/m)
  assert.match(adminUninstallScript(undefined), /then rm -f '\/usr\/local\/bin\/openagent'; fi/)
})

test('apt-get reads the list of packages when it knows none yet; the others install at once', () => {
  assert.equal(installPackagesLine('apt-get', ['libnss3-tools']), "DEBIAN_FRONTEND=noninteractive apt-get install -y 'libnss3-tools' || { apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y 'libnss3-tools'; }")
  assert.equal(installPackagesLine('dnf', ['nss-tools', 'nftables']), "dnf install -y 'nss-tools' 'nftables'")
})

test('the browsers’ certificate stores: Chrome’s, even before Chrome made it, and each Firefox profile’s, wherever Firefox came from', async () => {
  const home = await mkdtemp(join(tmpdir(), 'install-home-'))
  try {
    const profile = async (dir: string) => (await mkdir(dir, { recursive: true }), writeFile(join(dir, 'cert9.db'), ''))
    await profile(join(home, '.mozilla', 'firefox', 'abc.default-release'))
    await profile(join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox', 'def.default'))
    // A folder with no store in it is no profile.
    await mkdir(join(home, '.mozilla', 'firefox', 'Crash Reports'), { recursive: true })
    assert.deepEqual(await certificateStores(home, { withChrome: true }), [
      join(home, '.pki', 'nssdb'),
      join(home, '.mozilla', 'firefox', 'abc.default-release'),
      join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox', 'def.default'),
    ])
    // Taking the certificate off, a Chrome store that is not there is left alone.
    assert.deepEqual(await certificateStores(home, { withChrome: false }), [
      join(home, '.mozilla', 'firefox', 'abc.default-release'),
      join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox', 'def.default'),
    ])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the package manager is heard only when it fails, and then all it said is', () => {
  const quiet = (line: string) => installPackagesScript('dnf', ['x']).replace(installPackagesLine('dnf', ['x']), line)
  const run = (script: string) => spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' })
  const fine = run(quiet('echo progress; echo more >&2'))
  assert.deepEqual([fine.status, fine.stdout, fine.stderr], [0, '', ''])
  const failed = run(quiet('echo progress; echo "No match for argument: x" >&2; false'))
  assert.deepEqual([failed.status, failed.stdout, failed.stderr], [1, '', 'progress\nNo match for argument: x\n'])
})
