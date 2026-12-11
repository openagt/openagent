import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { memorySettings, rpcHost } from '@openagt/hooks/testing'
import type { RunFound } from '@openagt/hooks'
import { board, design, list, pick, session } from './server.js'

const git = nodeGitRunner()

async function put(root: string, folder: string, files: Record<string, string>) {
  await mkdir(join(root, 'designs', folder), { recursive: true })
  for (const [name, content] of Object.entries(files)) await writeFile(join(root, 'designs', folder, name), content)
}

const json = (title: string, boards: string[]) => JSON.stringify({ title, boards: boards.map(file => ({ file })) })

test("the designs are read from the project's folder and from each session's checkout, then its branch once the checkout is gone", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-server-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    await git(['config', 'user.email', 's@s'], root)
    await git(['config', 'user.name', 's'], root)
    await put(root, '2026-12-01_old', { 'design.json': json('Old', ['a.html']), 'a.html': '<p>old</p>' })
    await git(['add', '-A'], root)
    await git(['commit', '-q', '-m', 'init'], root)
    // A session that worked on a branch, committed its design, and whose checkout is gone.
    await git(['switch', '-q', '-c', 'agent-ended'], root)
    await put(root, '2026-12-05_ended', { 'design.json': json('Ended', ['a.html']), 'a.html': '<p>ended</p>' })
    await git(['add', '-A'], root)
    await git(['commit', '-q', '-m', 'design'], root)
    await git(['switch', '-q', 'main'], root)
    // A session at work, its checkout on disk, its second board not written yet.
    const checkout = join(root, '.branches', 'agent-working')
    await git(['worktree', 'add', '-q', checkout, '-b', 'agent-working'], root)
    await put(checkout, '2026-12-10_new', { 'design.json': json('New', ['a.html', 'b.html']), 'a.html': '<p>new</p>' })

    const runs: Record<string, RunFound> = { working: { checkout, changedNothing: false }, ended: { record: { branch: 'agent-ended' }, changedNothing: false }, nowhere: { record: {}, changedNothing: false } }
    const host = rpcHost({ root, settings: memorySettings(), run: async id => runs[id] })

    const listed = await list(host, { sessions: ['working', 'ended', 'nowhere', '../x'] })
    assert.deepEqual(listed.map(each => [each.folder, each.from, each.session, each.design?.title]), [
      ['2026-12-10_new', 'checkout', 'working', 'New'],
      ['2026-12-05_ended', 'branch', 'ended', 'Ended'],
      ['2026-12-01_old', 'project', undefined, 'Old'],
    ])
    assert.deepEqual(Object.keys(listed[0]!.written), ['a.html'], 'the boards written so far')

    assert.deepEqual((await session(host, { agentId: 'working' })).designs.map(each => each.folder), ['2026-12-10_new'])
    assert.equal((await session(host, { agentId: 'nowhere' })).from, 'gone')
    assert.equal((await design(host, { folder: '2026-12-05_ended', session: 'ended' }))?.design?.title, 'Ended')
    assert.equal(await design(host, { folder: '2026-12-05_ended' }), null, "not in the project's folder")
    assert.deepEqual(await board(host, { folder: '2026-12-05_ended', file: 'a.html', session: 'ended' }), { html: '<p>ended</p>' }, "a board from the branch's commit")
    assert.deepEqual(await board(host, { folder: '2026-12-01_old', file: 'a.html' }), { html: '<p>old</p>' })
    assert.equal(await board(host, { folder: '2026-12-10_new', file: 'b.html', session: 'working' }), null, 'not written yet')
    assert.equal(await board(host, { folder: '2026-12-01_old', file: '../../README.md' }), null)

    const picked = await pick(host, { folder: '2026-12-10_new', board: 'b.html', session: 'working' })
    assert.equal(picked.ok, true)
    assert.equal(JSON.parse(await readFile(join(checkout, 'designs', '2026-12-10_new', 'design.json'), 'utf8')).picked, 'b.html', "written in the session's checkout")
    const onBranch = await pick(host, { folder: '2026-12-05_ended', board: 'a.html', session: 'ended' })
    assert.equal(onBranch.ok, false, "a branch's design is a commit's")
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
