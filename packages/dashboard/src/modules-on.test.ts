import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { NO_PROJECT, calls, listProject, onThisComputer } from './test-support.js'

// What a module's server part is told of the modules on (`RpcHost.plugins`), as the skills
// module's choices read it through the dashboard's call: the distribution's, in the project called in.

/** The plugins and the skills of modules with no switch, as skills' server part says a session picks from. */
async function choices(projectId: string, input: object = {}): Promise<unknown> {
  const result = await calls.callModule(projectId, '@openagt/skills', 'skillChoices', input)
  if (!result.ok) throw new Error(result.error)
  const { always, plugins } = result.output as { always: string[]; plugins: unknown[] }
  return { always, plugins }
}

test("the modules on: with no project, the plugins every project has; in a project, the ones on there, each with its skills and whether it has a step; with `every`, every plugin, off ones too", () =>
  onThisComputer(async dir => {
    // github's skill is a session's with no project too: it works on GitHub in its copies of repos.
    // Account rotation gives no skill, but a session that goes without it is on each agent's own login (#2930).
    const rotation = { name: 'account-rotation', label: 'Account rotation', skills: [] }
    assert.deepEqual(await choices(NO_PROJECT), { always: ['github'], plugins: [rotation, { name: 'ask', label: 'Ask', skills: ['ask'] }, { name: 'logs', label: 'Logs', skills: ['logs'] }] }, 'account-rotation, ask and logs start on')
    const every = (await choices(NO_PROJECT, { every: true })) as { plugins: { name: string }[] }
    assert.ok(every.plugins.some(plugin => plugin.name === 'tickets'), 'every plugin a run gets something from, off ones too')
    assert.equal(every.plugins.some(plugin => plugin.name === 'notifications-browser'), false, 'not one a run gets nothing from')

    // A project on GitHub, with tickets on: github's and the scheduler's skills are every run's there, tickets' a pick beside ask's and logs'.
    const shop = join(dir, 'shop')
    await mkdir(shop)
    execFileSync('git', ['init', '-q'], { cwd: shop })
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:o/shop.git'], { cwd: shop })
    const id = await listProject(shop)
    assert.deepEqual(await calls.sendSwitchPlugin('tickets', true, id), { ok: true })
    assert.deepEqual(await choices(id), { always: ['github', 'scheduler'], plugins: [rotation, { name: 'ask', label: 'Ask', skills: ['ask'] }, { name: 'logs', label: 'Logs', skills: ['logs'] }, { name: 'tickets', label: 'Tickets', skills: ['tickets', 'queue', 'plan', 'plan-tickets', 'triage', 'update-tickets', 'suggest-tickets-to-work-on', 'work-queue'] }] })
  }))
