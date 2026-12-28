import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dashboardLogo, dashboardUnit, desktopEntry, unitWord } from './linux.js'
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
  // The dashboard pauses the sessions at work as it stops (#2452), and one that crashes leaves them at work (#3244): systemd's default would end their processes with it.
  assert.match(unit, /^KillMode=process$/m)
  assert.match(unit, /^WantedBy=default.target$/m)
})

test('the menu’s entry opens the address with the dashboard’s logo, in no terminal', () => {
  const entry = desktopEntry('/home/a/my apps/logo.svg')
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\nName=OpenAgent\n/)
  assert.match(entry, /^Exec=xdg-open http:\/\/localhost:4200$/m)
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

test('apt-get reads the list of packages when it knows none yet; the others install at once', () => {
  assert.equal(installPackagesLine('apt-get', ['libnss3-tools']), "DEBIAN_FRONTEND=noninteractive apt-get install -y 'libnss3-tools' || { apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y 'libnss3-tools'; }")
  assert.equal(installPackagesLine('dnf', ['nss-tools', 'nftables']), "dnf install -y 'nss-tools' 'nftables'")
})

test('the package manager is heard only when it fails, and then all it said is', () => {
  const quiet = (line: string) => installPackagesScript('dnf', ['x']).replace(installPackagesLine('dnf', ['x']), line)
  const run = (script: string) => spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' })
  const fine = run(quiet('echo progress; echo more >&2'))
  assert.deepEqual([fine.status, fine.stdout, fine.stderr], [0, '', ''])
  const failed = run(quiet('echo progress; echo "No match for argument: x" >&2; false'))
  assert.deepEqual([failed.status, failed.stdout, failed.stderr], [1, '', 'progress\nNo match for argument: x\n'])
})
