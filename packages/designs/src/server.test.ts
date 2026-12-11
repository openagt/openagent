import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { memorySettings, rpcHost } from '@openagt/hooks/testing'
import { projectDataDir } from '@openagt/store-filesystem'
import { board, design, list, pick, session } from './server.js'

const git = nodeGitRunner()

const json = (title: string, boards: string[], session?: string) => JSON.stringify({ title, ...(session !== undefined ? { session } : {}), boards: boards.map(file => ({ file })) })

test("the designs are read from the project's data, wherever its sessions wrote them; a session's tab shows the ones it made", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-server-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await projectDataDir(root), 'designs')
    const put = async (folder: string, files: Record<string, string>) => {
      await mkdir(join(data, folder), { recursive: true })
      for (const [name, content] of Object.entries(files)) await writeFile(join(data, folder, name), content)
    }
    await put('2026-12-01_old', { 'design.json': json('Old', ['a.html']), 'a.html': '<p>old</p>' })
    // A session at work, its second board not written yet.
    await put('2026-12-10_new', { 'design.json': json('New', ['a.html', 'b.html'], 'working'), 'a.html': '<p>new</p>' })
    await mkdir(join(data, 'notes'))
    const host = rpcHost({ root, settings: memorySettings() })

    const listed = await list(host, {})
    assert.deepEqual(listed.map(each => [each.folder, each.design?.title]), [
      ['2026-12-10_new', 'New'],
      ['2026-12-01_old', 'Old'],
    ])
    assert.deepEqual(Object.keys(listed[0]!.written), ['a.html'], 'the boards written so far')

    assert.deepEqual((await session(host, { agentId: 'working' })).map(each => each.folder), ['2026-12-10_new'])
    assert.deepEqual(await session(host, { agentId: '../x' }), [])
    assert.equal((await design(host, { folder: '2026-12-01_old' }))?.design?.title, 'Old')
    assert.equal(await design(host, { folder: '2026-12-02_none' }), null)
    assert.deepEqual(await board(host, { folder: '2026-12-01_old', file: 'a.html' }), { html: '<p>old</p>' })
    assert.equal(await board(host, { folder: '2026-12-10_new', file: 'b.html' }), null, 'not written yet')
    assert.equal(await board(host, { folder: '2026-12-01_old', file: '../../README.md' }), null)

    const picked = await pick(host, { folder: '2026-12-10_new', board: 'b.html' })
    assert.equal(picked.ok, true)
    assert.equal(JSON.parse(await readFile(join(data, '2026-12-10_new', 'design.json'), 'utf8')).picked, 'b.html', "written in the project's data")
    const wrong = await pick(host, { folder: '2026-12-10_new', board: 'z.html' })
    assert.equal(wrong.ok, false)
    assert.match(!wrong.ok ? wrong.error : '', /none of the boards/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
