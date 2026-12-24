import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId } from '../project-id.js'
import { listTestProject } from '../test-projects.js'
import { packagesOf } from '../distribution-packages.js'
import { handDownTestDistribution } from '../test-distribution.js'
import { onPlugins, onProjectPlugins, sendSwitchPlugin } from './plugins.js'
import { provideTestContext } from './test-context.js'

handDownTestDistribution()
provideTestContext()

test("Settings › Plugins lists the distribution's plugins with their rows, and switches one kept per project for every project, or in one that then differs", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-plugins-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
    const shop = join(dir, 'shop')
    await mkdir(shop)
    await listTestProject(shop, '2026-09-19T00:00:00.000Z')
    const id = projectId(shop)
    const rows = await onProjectPlugins(id)
    assert.deepEqual(
      rows?.map(row => `${row.name} ${row.on ? 'on' : 'off'}`),
      ['ask on', 'logs on', 'tickets off', 'designs off', 'queue off', 'browser off', 'scheduled-agents off', 'discord off', 'github-auto-reply off', 'host-github-actions off'],
      'in the distribution\'s order, ask and logs on as they start',
    )
    assert.ok(rows!.every(row => row.label !== row.name && row.about.length > 0), 'each has a name a person reads, and says what it does')
    assert.deepEqual((await onPlugins()).projects.map(row => `${row.name} ${row.on ? 'on' : 'off'}`), rows?.map(row => `${row.name} ${row.on ? 'on' : 'off'}`), 'as every project has them')
    assert.deepEqual(
      (await onPlugins()).computer.map(row => `${row.name} ${row.on ? 'on' : 'off'}`),
      ['notifications-command off', 'notifications-browser on', 'discover on', 'report-bug off', 'ui-renderer-mermaid off', 'host-claude-web off', 'usage-limit off'],
      'notifications-command, report-bug, ui-renderer-mermaid, host-claude-web and usage-limit start off, notifications-browser and discover on',
    )

    assert.deepEqual(await sendSwitchPlugin('tickets', true, id), { ok: true })
    const tickets = async () => {
      const [every, own] = await Promise.all([onPlugins(), onProjectPlugins(id)])
      const [everywhere, here] = [every.projects, own!].map(listed => listed.find(row => row.name === 'tickets')!)
      return { everywhere: everywhere!.on, here: here!.on, differs: (everywhere as (typeof every.projects)[number]).differs }
    }
    assert.deepEqual(await tickets(), { everywhere: false, here: true, differs: [id] }, 'on there alone')
    assert.ok((await packagesOf(shop)).some(pkg => pkg.name === '@openagt/tickets'), 'its package is the project\'s')
    assert.deepEqual(await sendSwitchPlugin('ask', false, id), { ok: true })
    assert.equal((await onProjectPlugins(id))?.find(row => row.name === 'ask')?.on, false)
    assert.deepEqual(await sendSwitchPlugin('notifications-command', true), { ok: true })
    assert.equal((await onPlugins()).computer.find(row => row.name === 'notifications-command')?.on, true, 'one kept per computer is switched with no project')

    assert.deepEqual(await sendSwitchPlugin('tickets', true), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: true, differs: [] }, 'on in every project')
    assert.deepEqual(await sendSwitchPlugin('tickets', false, id), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: false, differs: [id] }, 'off there alone')
    assert.equal((await packagesOf(shop)).some(pkg => pkg.name === '@openagt/tickets'), false)
    assert.deepEqual(await sendSwitchPlugin('tickets', true, id), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: true, differs: [] }, 'it follows again')
    assert.deepEqual(await sendSwitchPlugin('tickets', true, 'nowhere-1'), { ok: false, error: 'That project is not on this computer.' })
    assert.deepEqual(await sendSwitchPlugin('github', false, id), { ok: false, error: 'github is a core module, always on' })
    assert.deepEqual(await sendSwitchPlugin('nothing', true), { ok: false, error: 'No module is named nothing' })
    assert.equal(await onProjectPlugins('nowhere-1'), null)
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
