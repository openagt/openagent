import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NO_PROJECT, calls, listProject, onThisComputer } from './test-support.js'

/** The packages whose page the dashboard loads, by name: this computer's, and those the project `id` has. */
async function pages(id?: string): Promise<{ computer: string[]; project: string[] }> {
  const modules = await calls.onModules()
  const named = (some: typeof modules): string[] => some.map(module => module.package.replace('@openagt/', ''))
  return { computer: named(modules.filter(module => module.computer)), project: named(modules.filter(module => id !== undefined && module.projects.includes(id))) }
}

test("a new project has the pages of the core packages and of the plugins that start on, and so has a session with no project; a plugin's is there while it is on, this computer's alike", () =>
  onThisComputer(async dir => {
    const shop = join(dir, 'shop')
    await mkdir(shop)
    const id = await listProject(shop)
    const core = ['git-branches-ui', 'github-ui', 'saved-prompts', 'skills-ui', 'ui-pane-changes', 'ui-pane-files']
    assert.deepEqual(await pages(id), {
      computer: ['discover', 'notifications-browser', 'profiles', 'projects-ui', 'sessions', 'ui-card-waiting', 'ui-renderer-markdown', 'user-info'],
      project: ['ask', 'logs', ...core].sort(),
    })
    assert.deepEqual((await calls.onModules()).filter(module => module.sessions).map(module => module.package.replace('@openagt/', '')), ['ask', 'logs', ...core].sort())

    for (const [name, on, project] of [['logs', false, id], ['tickets', true, id], ['designs', true, id], ['scheduled-agents', true, id], ['notifications-browser', false, undefined], ['notifications-command', true, undefined]] as const) assert.deepEqual(await calls.sendSwitchPlugin(name, on, project), { ok: true }, name)
    assert.deepEqual(await pages(id), {
      computer: ['discover', 'notifications-command', 'profiles', 'projects-ui', 'sessions', 'ui-card-waiting', 'ui-renderer-markdown', 'user-info'],
      project: ['ask', 'designs', 'scheduled-agents', 'tickets', ...core].sort(),
    })
  }))

test("a package's own command and its server's functions answer, this computer's in no project and a project's in it", () =>
  onThisComputer(async dir => {
    const shop = join(dir, 'shop')
    await mkdir(shop)
    const id = await listProject(shop)
    // Which of a package's functions only read: a page asks each once at a time.
    const reads = Object.fromEntries((await calls.onModules()).map(module => [module.package, module.reads]))
    assert.ok(reads['@openagt/sessions']?.includes('usage'))
    assert.ok(!reads['@openagt/sessions']?.includes('recheck'), 'an act is no read')
    assert.ok(reads['@openagt/projects-ui']?.includes('repos'))
    // The pages of Tickets, Automations and Logs read through their server parts.
    await calls.sendSwitchPlugin('tickets', true, id)
    await calls.sendSwitchPlugin('scheduled-agents', true, id)
    for (const name of ['tickets', 'scheduled-agents', 'logs']) assert.ok((await calls.onModules()).find(module => module.package === `@openagt/${name}`)!.reads.length > 0, name)

    // sessions' own command, answering what it keeps for this computer: no sign-in under way,
    // and, on Linux with no display, no browser to sign in with.
    const where = process.platform === 'linux' && !process.env['DISPLAY'] && !process.env['WAYLAND_DISPLAY'] ? { noBrowser: true } : {}
    assert.deepEqual(await calls.runComputerCommand('@openagt/sessions', ['adding'], 'account-rotation'), { ok: true, output: { claude: where, codex: where } })
    // A command that reads standard input is handed it, and answers: here a code, with no sign-in waiting for one.
    assert.deepEqual(await calls.runComputerCommand('@openagt/sessions', ['add-code', 'claude'], 'account-rotation', 'KQ7M-4XPD'), { ok: false, error: 'No login waits for a code: start it again.' })

    // The Files pane reads the project's own files: none that git sees, in a folder that is no repository.
    await writeFile(join(shop, 'hello.txt'), 'hi')
    const files = await calls.callModule(id, '@openagt/ui-pane-files', 'project', {})
    assert.ok(files.ok && Array.isArray(files.output))
    assert.ok((await calls.callModule(NO_PROJECT, '@openagt/ui-pane-files', 'project', {})).ok, 'a session with no project has the pane too')
  }))

test("Settings › Profile saves through user-info's own function, called in no project, as the package is this computer's", () =>
  onThisComputer(async () => {
    /** The person as the call answers them, without git's email, which is whatever this computer's is. */
    const said = async () => {
      const { email: _email, ...person } = await calls.onPerson()
      return person
    }
    assert.deepEqual(await calls.callModule(null, '@openagt/user-info', 'saveName', { name: 'Ada King' }), { ok: true, output: null })
    assert.deepEqual(await said(), { name: 'Ada King', own: true })
    assert.deepEqual(await calls.callModule(null, '@openagt/user-info', 'saveName', { name: 'a\nb' }), { ok: false, error: 'A name is one line of at most 60 characters.' })
    // A package a project has is called in that project, never in none.
    assert.deepEqual(await calls.callModule(null, '@openagt/ui-pane-files', 'project', {}), { ok: false, error: "@openagt/ui-pane-files is not this computer's" })
  }))
