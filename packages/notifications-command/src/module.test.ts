import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlugins, type ProjectRef } from '@openagt/plugins'
import type { PullRequest } from '@openagt/sessions'
import type { SessionOutcome } from '@openagt/sessions/plugin'
import { memoryStore } from '@openagt/local-data/testing'
import { fakeSession } from '@openagt/sessions/testing'
import { NOTIFY_COMMAND, notificationsCommand } from './module.js'

// The plugin's two steps, as a session goes through them: the pull request noted as the session starts,
// the person's command at its end.

const PR = { number: 12, url: 'https://x/pull/12' }

test('a plugin kept per computer, off until a person switches it on', async () => {
  const module = notificationsCommand()
  assert.equal(module.plugin?.scope, 'computer')
  // Its Enabled row is read where the store keeps this computer's settings.
  const store = memoryStore()
  assert.deepEqual(await createPlugins([{ module }], { store }).on(), [])
  assert.deepEqual(await createPlugins([{ module, on: true }], { store }).on(), [module])
})

/** A session through the plugin's steps, from the pull request it starts with to how it ends; what the command wrote. */
async function run(end: { outcome: SessionOutcome; before?: PullRequest; after?: PullRequest; command?: string; project?: false }): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'notifications-command-')))
  const out = join(dir, 'out.txt')
  try {
    const project: ProjectRef = { id: 'p1', name: 'shop', dir }
    const ctx = fakeSession({ prompt: '/work-queue', ...(end.project === false ? {} : { project }), facts: end.before ? { github: { pr: end.before } } : {} })
    await ctx.settings.set(NOTIFY_COMMAND, end.command ?? `printf '%s|%s|%s|%s' "$PWD" "$STATUS" "$PR_URL" "$MESSAGE" > '${out}'`)
    const { start, end: notify } = notificationsCommand().sessions
    await start!(ctx)
    ctx.facts.github = end.after ? { pr: end.after } : {}
    ctx.outcome = end.outcome
    await notify!(ctx)
    return (await readFile(out, 'utf8').catch(() => '')).replace(dir, '<project>')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("a session that ends waiting sessions the command in the project's folder, saying what it asks", async () => {
  assert.equal(await run({ outcome: { status: 'waiting', question: 'Ship it?' } }), '<project>|waiting||shop: "/work-queue" is waiting for you: Ship it?')
})

test('a session that ends done runs it only with a pull request it did not start with', async () => {
  assert.equal(await run({ outcome: { status: 'done' }, after: PR }), '<project>|done|https://x/pull/12|shop: "/work-queue" opened a pull request: https://x/pull/12')
  assert.equal(await run({ outcome: { status: 'done' }, before: PR, after: PR }), '', 'the one it started with is no news')
  assert.equal(await run({ outcome: { status: 'done' } }), '')
  assert.equal(await run({ outcome: { status: 'failed', error: 'boom' }, after: PR }), '', 'a failed session is left to whoever looks at the sessions')
})

test('no command saved, nothing runs', async () => {
  assert.equal(await run({ outcome: { status: 'waiting', question: 'Ship it?' }, command: '' }), '')
})

test("a session with no project runs it in the person's home folder, named a session", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'notifications-command-session-'))
  try {
    const out = join(dir, 'out.txt')
    await run({ outcome: { status: 'waiting', question: 'Ship it?' }, project: false, command: `printf '%s|%s' "$PWD" "$MESSAGE" > '${out}'` })
    assert.equal(await readFile(out, 'utf8'), `${homedir()}|A session: "/work-queue" is waiting for you: Ship it?`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a command that fails throws, for the session to say on its log', async () => {
  await assert.rejects(run({ outcome: { status: 'waiting', question: 'Ship it?' }, command: 'exit 4' }), { message: 'it exited 4' })
})
