import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { RunContext } from '@openagt/hooks'
import type { GhRunner } from '@openagt/github'
import replies, { noLongerAskedOf } from './module.js'

// GitHub replies: its skill's row is the scheduler's, whose check runs this package's command.

test('its check runs the command OpenAgent ships, by name, never npx: the package is on no registry; its skill names that command, and switched on it brings Automations', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  const when = /^\s*when: (.+)$/m.exec(skill)?.[1]
  assert.equal(when, 'github-auto-reply replies --since "$SWITCHED_ON"')
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { bin: Record<string, string> }
  assert.ok(manifest.bin['github-auto-reply'], 'the command is this package\'s')
  const given = await replies.hooks['run.skills']!({ options: {} })
  assert.deepEqual(given.map(one => ({ name: one.name, command: one.command, dir: fileURLToPath(one.dir) })), [{ name: 'reply', command: 'github-auto-reply', dir: fileURLToPath(new URL('../', import.meta.url)) }])
  assert.deepEqual(replies.plugin?.needs, ['scheduled-agents'])
})

test("its skill tells a woken agent to answer every comment of its own pull request, /agent or not, each where it was written, a question its work answered too", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /a pull request of yours .* a maintainer commented, reviewed or commented on a line, \/agent or not/)
  assert.match(skill, /also when your answer is that nothing changes/)
  assert.match(skill, /Answer each one where it was written.*a line comment .* with a reply in its own thread/)
  assert.match(skill, /A question your work answered.* gets that answer there too, not only in your final message/)
})

test('its row lets 4 runs work at once, each on a thread of its own: one busy thread holds up no other', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^schedule:\n {2}each: true\n {2}agents: 4\n/m)
})

test("its run step has the run ask, just before a queued GitHub message is sent, which of its parts the run's account answered or are gone, read where the run works", async () => {
  const ctx = { workspace: '/w/run', facts: { github: { account: 'brillout-agent' } } } as unknown as RunContext
  await replies.hooks['run.step']![0]!.run(ctx)
  assert.ok(ctx.queuedParts?.['github'], 'its group: the check queues as it')
  const read = { data: { repository: { issues: { nodes: [] }, pullRequests: { nodes: [{ number: 1, url: 'https://github.com/o/r/pull/1', title: 'x', headRefName: 'b1', isCrossRepository: false, comments: { nodes: [] }, reviews: { nodes: [{ id: 'PRR_1', author: { login: 'rom' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-06T15:00:00Z', url: 'u', comments: { nodes: [
    { id: 'r1', author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'Why?', createdAt: '2026-12-06T15:10:00Z', url: 'u1', path: 'a.ts', line: 3 },
    { id: 'r1a', author: { login: 'brillout-agent' }, authorAssociation: 'NONE', body: 'Because.', createdAt: '2026-12-06T15:11:00Z', url: 'u1a', path: 'a.ts', line: 3, replyTo: { id: 'r1' } },
    { id: 'r2', author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'And this?', createdAt: '2026-12-06T15:12:00Z', url: 'u2', path: 'a.ts', line: 9 },
  ] } }] }, commits: { nodes: [] } }] } } } }
  const where: (string | undefined)[] = []
  const gh: GhRunner = async (args, cwd) => (where.push(cwd), args.at(-1)!.startsWith('query=query { nodes') ? '{}' : JSON.stringify(read))
  const parts = [{ key: 'r1@2026-12-06T15:10:00Z', text: 'Why?' }, { key: 'r2@2026-12-06T15:12:00Z', text: 'And this?' }]
  assert.deepEqual(await noLongerAskedOf(ctx, parts, gh), ['r1@2026-12-06T15:10:00Z'])
  assert.deepEqual(where, ['/w/run'])
})
