import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { dataScopeAt, dataDir, writeFileWhole } from '@openagt/local-data'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { list, meta, show } from './server.js'

const git = nodeGitRunner()

test("the server part reads the tickets as the command does: every row, one ticket by its file or its path with its plan, and the import stamp", async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'tickets-server-')))
  try {
    await git(['init', '-q', '-b', 'main'], repo)
    await git(['config', 'user.email', 's@s'], repo)
    await git(['config', 'user.name', 's'], repo)
    await git(['commit', '-q', '--allow-empty', '-m', 'init'], repo)
    const host = rpcHost({ root: repo, settings: memorySettings() })
    assert.deepEqual(await list(host, {}), [], 'no tickets yet')
    assert.deepEqual(await meta(host, {}), {})
    const tickets = join(await dataDir(await dataScopeAt(repo)), 'tickets')
    await writeFileWhole(join(tickets, '2026-08-30_a.md'), 'Priority: 8\n\n# A\n\n## TLDR\n\nThe first.\n')
    await writeFileWhole(join(tickets, '2026-08-29_b.md'), '# B\n')
    await writeFileWhole(join(tickets, '2026-08-29_b.plan.md'), 'Effort: 1\n\n# [Plan] B\n')
    await writeFileWhole(join(tickets, 'meta.json'), '{"lastImportedAt":"2026-09-01T00:00:00.000Z"}\n')
    assert.deepEqual((await list(host, {})).map(ticket => [ticket.file, ticket.title, ticket.planned]), [['2026-08-30_a.md', 'A', false], ['2026-08-29_b.md', 'B', true]], 'in the order the command lists them')
    const shown = await show(host, { file: 'tickets/2026-08-29_b.md' })
    assert.equal(shown?.ticket.content, '# B\n')
    assert.equal(shown?.plan, 'Effort: 1\n\n# [Plan] B\n')
    assert.equal((await show(host, { file: '2026-08-30_a.md' }))?.plan, undefined, 'by its bare file too, with no plan')
    assert.equal(await show(host, { file: '2026-08-31_gone.md' }), null, 'a ticket the project does not have')
    assert.equal(await show(host, { file: '../README.md' }), null, 'nor anything that is no ticket')
    assert.deepEqual(await meta(host, {}), { lastImportedAt: '2026-09-01T00:00:00.000Z' })
  } finally {
    await rm(repo, { recursive: true, force: true, maxRetries: 10 })
  }
})
