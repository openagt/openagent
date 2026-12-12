import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { memorySettings, rpcHost } from '@openagt/hooks/testing'
import { projectDataDir } from '@openagt/store-filesystem'
import type { InboxLine } from '@openagt/hooks'
import { board, comment, comments, design, list, LIVE_FILE, pick, reply, room, session, started } from './server.js'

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

    // A design's live room is kept beside its boards; a folder that is no design of the project's has none.
    assert.deepEqual(await room(host, { room: '2026-12-01_old' }), { file: join(data, '2026-12-01_old', LIVE_FILE) })
    assert.equal(await room(host, { room: '2026-12-02_none' }), undefined)
    assert.equal(await room(host, { room: '../2026-12-01_old' }), undefined)

    const picked = await pick(host, { folder: '2026-12-10_new', board: 'b.html' })
    assert.equal(picked.ok, true)
    assert.equal(JSON.parse(await readFile(join(data, '2026-12-10_new', 'design.json'), 'utf8')).picked, 'b.html', "written in the project's data")
    const wrong = await pick(host, { folder: '2026-12-10_new', board: 'z.html' })
    assert.equal(wrong.ok, false)
    assert.match(!wrong.ok ? wrong.error : '', /none of the options/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('an ask goes to the session that made the design, waking it, a picture with it; a note wakes nobody; a session gone, the page starts one', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-comments-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await projectDataDir(root), 'designs')
    await mkdir(join(data, '2026-12-10_pay'), { recursive: true })
    await writeFile(join(data, '2026-12-10_pay', 'design.json'), JSON.stringify({ title: 'Pay', session: 'maker', boards: [{ file: 'a.html', title: 'A · Big button', w: 400, h: 300 }] }))
    await writeFile(join(data, '2026-12-10_pay', 'a.html'), '<!doctype html><html><head></head><body><button id="pay">Pay</button></body></html>')
    const said: Array<[string, InboxLine]> = []
    let live = new Set(['maker'])
    const host = rpcHost({ root, settings: memorySettings(), caller: { login: 'ana', name: 'Ana', owner: false, teamOwner: 'ana' }, run: async id => (live.has(id) ? ({ id } as never) : undefined), say: async (id, line) => void said.push([id, line]) })
    const element = { label: 'button · Pay', selector: 'button#pay', rect: { x: 8, y: 8, w: 40, h: 20 } }

    const asked = await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'a.html', state: 'dark', element, marks: [{ kind: 'box', colour: '#e5484d', from: [4, 4], to: [60, 40] }], at: [48, 8], text: 'Make it green' })
    assert.ok(asked.ok)
    assert.equal(asked.ok && asked.sent, 'maker')
    assert.deepEqual(asked.ok && asked.comment.sessions, ['maker'], 'noted on the comment')
    assert.deepEqual(asked.ok && asked.comment.by, { name: 'Ana', login: 'ana' }, 'on a team, by their login, their picture when they have one')
    assert.equal(said.length, 1)
    const [to, line] = said[0]!
    assert.equal(to, 'maker')
    assert.equal(line.kind, 'message')
    const text = line.kind === 'message' ? line.text : ''
    assert.match(text, /Ana commented on the design "Pay" \(2026-12-10_pay\):/)
    assert.match(text, /> Make it green/)
    assert.match(text, /Board: A · Big button \(a\.html\), in the view "dark"/)
    assert.match(text, /Element: button · Pay \(button#pay\)/)
    assert.match(text, /designs answer 2026-12-10_pay \S+ < answer\.md/)

    const note = await comment(host, { folder: '2026-12-10_pay', kind: 'note', board: 'a.html', marks: [], at: [0, 0], text: 'Ask legal about the words' })
    assert.ok(note.ok && note.sent === undefined && note.start === undefined)
    assert.equal(said.length, 1, 'a note wakes nobody')

    const id = asked.ok ? asked.comment.id : ''
    const replied = await reply(host, { folder: '2026-12-10_pay', id, text: 'Greener' })
    assert.equal(replied.ok && replied.sent, 'maker')
    assert.match(said[1]![1].kind === 'message' ? said[1]![1].text : '', /Ana replied in the thread of comment/)

    const all = await comments(host, { folder: '2026-12-10_pay' })
    assert.deepEqual(all.map(each => [each.kind, each.text, each.replies.length]), [
      ['ask', 'Make it green', 1],
      ['note', 'Ask legal about the words', 0],
    ])
    assert.equal((await design(host, { folder: '2026-12-10_pay' }))?.comments?.owed, 1, 'an answer owed')

    // Its session deleted: the page is told to start one, and says which it started.
    live = new Set()
    const again = await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: 'And bigger' })
    assert.ok(again.ok && again.start)
    assert.equal(again.ok && again.start?.title, 'Design: Pay')
    assert.match(again.ok ? (again.start?.prompt ?? '') : '', /> And bigger/)
    const noted = await started(host, { folder: '2026-12-10_pay', id: again.ok ? again.comment.id : '', session: 'fresh' })
    assert.deepEqual(noted.ok && noted.comment.sessions, ['fresh'])
    live = new Set(['fresh'])
    await reply(host, { folder: '2026-12-10_pay', id: again.ok ? again.comment.id : '', text: 'Much bigger' })
    assert.equal(said.at(-1)![0], 'fresh', 'the thread goes on with the session that took it up')

    assert.deepEqual(await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'z.html', marks: [], at: [0, 0], text: 'x' }), { ok: false, error: 'No such board.' })
    // A note may stand on the canvas beside the boards; an ask is about a board.
    const beside = await comment(host, { folder: '2026-12-10_pay', kind: 'note', marks: [{ kind: 'box', colour: '#e5484d', from: [0, 0], to: [9, 9] }], at: [-200, 40], text: 'Room for a fourth option here' })
    assert.ok(beside.ok)
    assert.equal(beside.ok && beside.comment.board, undefined)
    assert.deepEqual(beside.ok && [beside.comment.at, beside.comment.marks], [[-200, 40], []])
    assert.deepEqual(await comment(host, { folder: '2026-12-10_pay', kind: 'ask', marks: [], at: [0, 0], text: 'x' }), { ok: false, error: 'No such board.' })
    assert.equal((await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: '  ' })).ok, false)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('designs of one day come newest first by when each was made, not by their names: a session\'s tab shows the last one it made', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-order-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await projectDataDir(root), 'designs')
    const made = async (folder: string, at: string) => {
      await mkdir(join(data, folder), { recursive: true })
      await writeFile(join(data, folder, 'design.json'), JSON.stringify({ title: folder, session: 's1', made: at, boards: [{ file: 'a.html' }] }))
    }
    // As a session made them: the plain one first, then two more, whose names sort before it.
    await made('2026-12-12_simple-landing-page', '2026-12-12T02:32:00.000Z')
    await made('2026-12-12_landing-page-bolder', '2026-12-12T02:37:00.000Z')
    await made('2026-12-12_landing-page-from-scratch', '2026-12-12T02:47:00.000Z')
    await made('2026-12-11_yesterday', '2026-12-11T20:00:00.000Z')
    const host = rpcHost({ root, settings: memorySettings() })
    const newest = ['2026-12-12_landing-page-from-scratch', '2026-12-12_landing-page-bolder', '2026-12-12_simple-landing-page', '2026-12-11_yesterday']
    assert.deepEqual((await list(host, {})).map(each => each.folder), newest)
    assert.deepEqual((await session(host, { agentId: 's1' })).map(each => each.folder), newest)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
