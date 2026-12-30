import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { calls, listProject, onThisComputer } from './test-support.js'

const { onPlugins, onProjectPlugins, sendSwitchPlugin } = calls

/** Rows as a person reads them: each plugin, and whether it is on. */
const said = (rows: readonly { name: string; on: boolean }[]): string[] => rows.map(row => `${row.name} ${row.on ? 'on' : 'off'}`)

test("Settings › Plugins lists the distribution's plugins with their rows, and switches one kept per project for every project, or in one that then differs", () =>
  onThisComputer(async dir => {
    const shop = join(dir, 'shop')
    await mkdir(shop)
    const id = await listProject(shop)
    const rows = (await onProjectPlugins(id))!
    assert.deepEqual(said(rows), ['ask on', 'logs on', 'tickets off', 'designs off', 'browser off', 'discord off', 'github-auto-reply off'], "in the distribution's order, ask and logs on as they start")
    assert.ok(rows.every(row => row.label !== row.name && row.about.length > 0), 'each has a name a person reads, and says what it does')
    assert.deepEqual(said((await onPlugins()).projects), said(rows), 'as every project has them')
    assert.deepEqual(
      said((await onPlugins()).computer),
      ['safe off', 'notifications-command off', 'notifications-browser on', 'discover on', 'report-bug off', 'ui-renderer-mermaid off', 'account-rotation on', 'usage-limit off', 'cleanup on', 'computer-resources on'],
      'notifications-browser, discover, account-rotation, cleanup and computer-resources start on, the others off',
    )

    const tickets = async () => {
      const [every, own] = await Promise.all([onPlugins(), onProjectPlugins(id)])
      const everywhere = every.projects.find(row => row.name === 'tickets')!
      // The project has its page once it is on there.
      const page = (await calls.onModules()).some(module => module.package === '@openagt/tickets' && module.projects.includes(id))
      return { everywhere: everywhere.on, here: own!.find(row => row.name === 'tickets')!.on, page, differs: everywhere.differs }
    }
    assert.deepEqual(await tickets(), { everywhere: false, here: false, page: false, differs: [] })
    assert.deepEqual(await sendSwitchPlugin('tickets', true, id), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: false, here: true, page: true, differs: [id] }, 'on there alone')
    assert.deepEqual(await sendSwitchPlugin('ask', false, id), { ok: true })
    assert.equal((await onProjectPlugins(id))?.find(row => row.name === 'ask')?.on, false)
    assert.deepEqual(await sendSwitchPlugin('notifications-command', true), { ok: true })
    assert.equal((await onPlugins()).computer.find(row => row.name === 'notifications-command')?.on, true, 'one kept per computer is switched with no project')

    assert.deepEqual(await sendSwitchPlugin('tickets', true), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: true, page: true, differs: [] }, 'on in every project')
    assert.deepEqual(await sendSwitchPlugin('tickets', false, id), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: false, page: false, differs: [id] }, 'off there alone')
    assert.deepEqual(await sendSwitchPlugin('tickets', true, id), { ok: true })
    assert.deepEqual(await tickets(), { everywhere: true, here: true, page: true, differs: [] }, 'it follows again')
    assert.deepEqual(await sendSwitchPlugin('tickets', true, 'nowhere-1'), { ok: false, error: 'That project is not on this computer.' })
    assert.deepEqual(await sendSwitchPlugin('github', false, id), { ok: false, error: 'github has no switch: it is always on' })
    assert.deepEqual(await sendSwitchPlugin('nothing', true), { ok: false, error: 'No module is named nothing' })
    assert.equal(await onProjectPlugins('nowhere-1'), null)
  }))
