import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { dataDir, dataScopeAt } from '@openagt/local-data'
import type { InboxLine } from '@openagt/agent-driver'
import { changeComment } from './comments.js'
import { notePut } from './puts.js'
import { asksOf } from './thread.js'
import { keepBoards, keptIn } from './undo.js'
import { board, comment, comments, design, edit, hand, list, LIVE_FILE, pick, picture, pictureSize, puts, remove, reply, resolve, rethink, room, session, started, undo } from './server.js'

const git = nodeGitRunner()

const json = (title: string, boards: string[], session?: string) => JSON.stringify({ title, ...(session !== undefined ? { session } : {}), boards: boards.map(file => ({ file })) })

test("the designs are read from the project's data, wherever its sessions wrote them; a session's tab shows the ones it made", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-server-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await dataDir(await dataScopeAt(root)), 'designs')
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

    assert.deepEqual((await session(host, { sessionId: 'working' })).map(each => each.folder), ['2026-12-10_new'])
    assert.deepEqual(await session(host, { sessionId: '../x' }), [])
    // What a session put, and when, over every design: the oldest first.
    await notePut(await dataDir(await dataScopeAt(root)), '2026-12-10_new', 'a.html', 'working', '2026-12-10T10:00:05.000Z')
    await notePut(await dataDir(await dataScopeAt(root)), '2026-12-01_old', 'a.html', 'working', '2026-12-10T10:00:01.000Z')
    await notePut(await dataDir(await dataScopeAt(root)), '2026-12-10_new', 'design.json', 'another', '2026-12-10T10:00:03.000Z')
    assert.deepEqual(await puts(host, { sessionId: 'working' }), [
      { folder: '2026-12-01_old', file: 'a.html', at: '2026-12-10T10:00:01.000Z' },
      { folder: '2026-12-10_new', file: 'a.html', at: '2026-12-10T10:00:05.000Z' },
    ])
    assert.deepEqual(await puts(host, { sessionId: '../x' }), [])
    // Its tab shows the design of another session it changed too: the card in its chat opens the tab on it.
    assert.deepEqual((await session(host, { sessionId: 'working' })).map(each => each.folder), ['2026-12-10_new', '2026-12-01_old'])
    assert.deepEqual((await session(host, { sessionId: 'another' })).map(each => each.folder), ['2026-12-10_new'])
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
    const data = join(await dataDir(await dataScopeAt(root)), 'designs')
    await mkdir(join(data, '2026-12-10_pay'), { recursive: true })
    await writeFile(join(data, '2026-12-10_pay', 'design.json'), JSON.stringify({ title: 'Pay', session: 'maker', boards: [{ file: 'a.html', title: 'A · Big button', w: 400, h: 300 }] }))
    await writeFile(join(data, '2026-12-10_pay', 'a.html'), '<!doctype html><html><head></head><body><button id="pay">Pay</button></body></html>')
    const said: Array<[string, InboxLine]> = []
    let live = new Set(['maker'])
    const host = rpcHost({ root, settings: memorySettings(), caller: { login: 'ana', name: 'Ana', owner: false, owners: ['ana'] }, plugins: pluginsWithSessions({ list: async (_project, wanted) => (wanted?.ids ?? []).filter(id => live.has(id)).map(id => sessionSummary({ id })), steer: async ({ id }, line) => void said.push([id, line]) }) })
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

    // One typed with nothing pointed at is about the whole design; one about an element never is.
    const wide = await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: 'Warmer colours', whole: true })
    assert.equal(wide.ok && wide.comment.whole, true)
    const told = said.at(-1)![1]
    assert.match(told.kind === 'message' ? told.text : '', /\nAbout: the whole design/)
    const narrow = await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'a.html', element, marks: [], at: [0, 0], text: 'Warmer', whole: true })
    assert.equal(narrow.ok && narrow.comment.whole, undefined)

    assert.deepEqual(await comment(host, { folder: '2026-12-10_pay', kind: 'ask', board: 'z.html', marks: [], at: [0, 0], text: 'x' }), { ok: false, error: 'No such board.' })
    // A note may stand on the canvas beside the boards, with what was drawn there in the canvas's pixels; an ask is about a board.
    const beside = await comment(host, { folder: '2026-12-10_pay', kind: 'note', marks: [{ kind: 'box', colour: '#e5484d', from: [0, 0], to: [9, 9] }], at: [-200, 40], text: 'Room for a fourth option here' })
    assert.ok(beside.ok)
    assert.equal(beside.ok && beside.comment.board, undefined)
    assert.deepEqual(beside.ok && [beside.comment.at, beside.comment.marks], [[-200, 40], [{ kind: 'box', colour: '#e5484d', from: [0, 0], to: [9, 9] }]])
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
    const data = join(await dataDir(await dataScopeAt(root)), 'designs')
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
    assert.deepEqual((await session(host, { sessionId: 's1' })).map(each => each.folder), newest)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('a thread is resolved by anyone, its words changed by who wrote it, and it is deleted by who wrote it or the team\'s owner', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-threads-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await dataDir(await dataScopeAt(root)), 'designs')
    const folder = '2026-12-10_pay'
    await mkdir(join(data, folder, 'comments'), { recursive: true })
    await writeFile(join(data, folder, 'design.json'), JSON.stringify({ title: 'Pay', boards: [{ file: 'a.html', title: 'A', w: 400, h: 300 }] }))
    const as = (login: string, owner = false) => rpcHost({ root, settings: memorySettings(), caller: { login, name: login, owner, owners: ['olga', 'oscar'] } })
    const [ana, ben, olga, oscar] = [as('ana'), as('ben'), as('olga', true), as('oscar', true)]
    const note = async (host: ReturnType<typeof as>, text: string) => {
      const made = await comment(host, { folder, kind: 'note', board: 'a.html', marks: [], at: [0, 0], text })
      assert.ok(made.ok)
      return made.comment.id
    }
    const first = await note(ana, 'Tighter')
    const second = await note(ana, 'Bolder')

    // Each reader is told what they may do with each thread.
    const seen = async (host: ReturnType<typeof as>) => (await comments(host, { folder })).map(each => [each.text, each.mine ?? false, each.removable ?? false])
    assert.deepEqual(await seen(ana), [['Tighter', true, true], ['Bolder', true, true]])
    assert.deepEqual(await seen(ben), [['Tighter', false, false], ['Bolder', false, false]])
    assert.deepEqual(await seen(olga), [['Tighter', false, true], ['Bolder', false, true]], 'an owner deletes anyone\'s')
    assert.deepEqual(await seen(oscar), await seen(olga), 'so does every other owner')

    // Anyone resolves, and opens again; resolved, nothing is owed.
    const asked = await comment(ana, { folder, kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: 'Greener' })
    assert.ok(asked.ok)
    assert.equal((await design(ana, { folder }))?.comments?.owed, 1)
    const resolved = await resolve(ben, { folder, id: asked.comment.id, resolved: true })
    assert.ok(resolved.ok)
    assert.equal(resolved.comment.resolved?.by.login, 'ben')
    assert.equal((await design(ana, { folder }))?.comments?.owed, 0, 'a resolved ask waits on nobody')
    const reopened = await resolve(ana, { folder, id: asked.comment.id, resolved: false })
    assert.ok(reopened.ok && reopened.comment.resolved === undefined)
    assert.equal((await design(ana, { folder }))?.comments?.owed, 1)

    // Its words: who wrote it, nobody else, not even the owner.
    assert.deepEqual(await edit(ben, { folder, id: first, text: 'Looser' }), { ok: false, error: 'Only the author of a comment can edit it.' })
    assert.equal((await edit(olga, { folder, id: first, text: 'Looser' })).ok, false)
    const edited = await edit(ana, { folder, id: first, text: '  Much tighter ' })
    assert.ok(edited.ok)
    assert.equal(edited.comment.text, 'Much tighter')
    assert.ok(edited.comment.edited !== undefined, 'it says it was edited')
    assert.equal((await edit(ana, { folder, id: first, text: ' ' })).ok, false)

    // Deleted: by who wrote it, or the owner; its picture goes with it.
    assert.equal((await remove(ben, { folder, id: first })).ok, false)
    await writeFile(join(data, folder, 'comments', `${asked.comment.id}.png`), 'png')
    const all = JSON.parse(await readFile(join(data, folder, 'comments.json'), 'utf8')) as Array<{ id: string; picture?: string }>
    await writeFile(join(data, folder, 'comments.json'), JSON.stringify(all.map(each => (each.id === asked.comment.id ? { ...each, picture: `comments/${each.id}.png` } : each))))
    assert.equal((await remove(ana, { folder, id: asked.comment.id })).ok, true)
    await assert.rejects(access(join(data, folder, 'comments', `${asked.comment.id}.png`)), 'its picture is gone with it')
    assert.equal((await remove(olga, { folder, id: second })).ok, true, 'the owner deletes a teammate\'s')
    assert.deepEqual((await comments(ana, { folder })).map(each => each.text), ['Much tighter'])
    assert.equal((await remove(ana, { folder, id: 'c-none' })).ok, false)

    // On a computer of one person, every comment is theirs.
    const alone = rpcHost({ root, settings: memorySettings() })
    assert.deepEqual((await comments(alone, { folder })).map(each => [each.mine, each.removable]), [[true, true]])
    assert.equal((await edit(alone, { folder, id: first, text: 'Mine now' })).ok, true)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("a board's picture is drawn at the board's size, a page board's at the width and height the page shows it at, within bounds", async () => {
  const fixed = { file: 'a.html', title: 'A', x: 0, y: 0, w: 1280, h: 800 }
  const page = { ...fixed, file: 'page.html', page: true as const }
  assert.deepEqual(pictureSize(fixed, { width: 390, height: 5000 }), { w: 1280, h: 800 }, 'a fixed board is its own size, whatever is asked')
  assert.deepEqual(pictureSize(page, { width: 390.4, height: 2400 }), { w: 390, h: 2400 })
  assert.deepEqual(pictureSize(page, {}), { w: 1280, h: 800 }, 'unsaid: the size its design gives it')
  assert.deepEqual(pictureSize(page, { width: 9e9, height: '1' }), { w: 4000, h: 800 })
  assert.deepEqual(pictureSize(page, { width: 3, height: 9e9 }), { w: 200, h: 8000 })

  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-picture-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const data = join(await dataDir(await dataScopeAt(root)), 'designs')
    await mkdir(join(data, '2026-12-10_pay'), { recursive: true })
    await writeFile(join(data, '2026-12-10_pay', 'design.json'), JSON.stringify({ title: 'Pay', boards: [{ file: 'a.html', w: 200, h: 100 }, { file: 'b.html' }] }))
    await writeFile(join(data, '2026-12-10_pay', 'a.html'), '<!doctype html><p>Pay</p>')
    const host = rpcHost({ root, settings: memorySettings() })
    assert.deepEqual(await picture(host, { folder: '2026-12-10_pay', file: 'z.html' }), { ok: false, error: 'No such board.' })
    assert.deepEqual(await picture(host, { folder: '2026-12-10_pay', file: '../a.html' }), { ok: false, error: 'No such board.' })
    assert.deepEqual(await picture(host, { folder: '2026-12-10_pay', file: 'b.html' }), { ok: false, error: 'The board is not written yet.' })
    // Drawn by this computer's Chrome: a PNG where there is one, else why not, in words.
    const drawn = await picture(host, { folder: '2026-12-10_pay', file: 'a.html' })
    if (drawn.ok) assert.equal(Buffer.from(drawn.png, 'base64').subarray(1, 4).toString(), 'PNG')
    else assert.match(drawn.error, /^Could not draw the board: /)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("an answer is undone alone: its change is taken out of the boards, a later one's stays; the undo is taken back; a different try undoes the last one and asks again", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-undo-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const project = await dataDir(await dataScopeAt(root))
    const data = join(project, 'designs')
    const folder = '2026-12-10_pay'
    const at = (file: string) => join(data, folder, file)
    const page = (head: string, body: string) => `<h1>${head}</h1>\n<main>\n<p>${body}</p>\n</main>\n<footer>Pay</footer>`
    const boards = async () => JSON.parse(await readFile(at('design.json'), 'utf8')).boards.map((each: { file: string }) => each.file) as string[]
    await mkdir(join(data, folder), { recursive: true })
    await writeFile(at('design.json'), JSON.stringify({ title: 'Pay', session: 'maker', boards: [{ file: 'a.html', title: 'A', w: 400, h: 300 }] }))
    await writeFile(at('a.html'), page('Pay', 'first'))
    const said: string[] = []
    const host = rpcHost({ root, settings: memorySettings(), caller: { login: 'ana', name: 'Ana', owner: false, owners: ['ana'] }, plugins: pluginsWithSessions({ list: async () => [sessionSummary()], steer: async (_run, line) => void said.push(line.kind === 'message' ? line.text : '') }) })
    // The agent's work for an ask, as `designs put` and `designs answer` leave it: the boards kept as the answer leaves them.
    const answers = async (id: string, html: string, more: string | undefined, text: string) => {
      await writeFile(at('a.html'), html)
      if (more !== undefined) {
        await writeFile(at(more), '<p>more</p>')
        await writeFile(at('design.json'), JSON.stringify({ title: 'Pay', session: 'maker', boards: [...JSON.parse(await readFile(at('design.json'), 'utf8')).boards, { file: more, title: 'More', x: 520, y: 0, w: 400, h: 300 }] }))
      }
      const answered = await changeComment(project, folder, id, each => ({ ...each, replies: [...each.replies, { by: { name: 'Agent' }, at: new Date().toISOString(), text, agent: true as const }] }))
      await keepBoards(project, folder, keptIn(asksOf(answered).at(-1)!.kept!, 'after'))
    }
    const thread = async (id: string) => (await comments(host, { folder })).find(each => each.id === id)!

    const one = await comment(host, { folder, kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: 'Make it green' })
    assert.ok(one.ok)
    const first = one.ok ? one.comment.id : ''
    assert.equal(one.ok && one.comment.kept, `comments/${first}/0`)
    assert.equal(await readFile(at(`comments/${first}/0/before/a.html`), 'utf8'), page('Pay', 'first'), 'the boards are kept as they were before the ask')
    assert.deepEqual(await undo(host, { folder, id: first, reply: 0, undone: true }), { ok: false, error: 'No such answer.' }, 'nothing to undo before the agent answers')
    await answers(first, page('Pay', 'green'), 'b.html', 'It is green now')

    // A second ask, in its own thread, answered after, on another part of the same board.
    const two = await comment(host, { folder, kind: 'ask', board: 'a.html', marks: [], at: [0, 0], text: 'A bigger title' })
    const second = two.ok ? two.comment.id : ''
    await answers(second, page('PAY', 'green'), undefined, 'Bigger')
    // The person picks the board the first answer made.
    assert.ok((await pick(host, { folder, board: 'b.html' })).ok)

    // Undo the first: its change is out, the board it added with it; the second's stays, and stands.
    assert.deepEqual(await undo(host, { folder, id: first, reply: 0, undone: true }), { ok: true })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('PAY', 'first'))
    assert.deepEqual(await boards(), ['a.html'])
    assert.equal((await design(host, { folder }))?.design?.status, 'open', 'the option picked is gone with its board')
    assert.equal((await thread(first)).replies[0]!.undone?.by.login, 'ana')
    assert.equal((await thread(second)).replies[0]!.undone, undefined, 'the later answer is not undone')
    assert.deepEqual(await undo(host, { folder, id: first, reply: 0, undone: true }), { ok: false, error: 'This answer is undone already.' })
    assert.deepEqual(await undo(host, { folder, id: second, reply: 0, undone: false }), { ok: false, error: 'This answer is not undone.' })
    assert.ok(JSON.parse(await readFile(at('by-hand.json'), 'utf8'))['a.html'], 'the agent reads the board again before it writes over it')

    // Taken back: its change is in again, over the second's.
    assert.deepEqual(await undo(host, { folder, id: first, reply: 0, undone: false }), { ok: true })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('PAY', 'green'))
    assert.deepEqual(await boards(), ['a.html', 'b.html'])
    assert.equal((await thread(first)).replies[0]!.undone, undefined)

    // Undo the second alone. Where the design stands is the person's, not the agent's work: a pick made since stays.
    // Changed since in the same place, an undo is not taken back over the change.
    assert.ok((await pick(host, { folder, board: 'b.html' })).ok)
    assert.deepEqual(await undo(host, { folder, id: second, reply: 0, undone: true }), { ok: true })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('Pay', 'green'))
    assert.deepEqual(await boards(), ['a.html', 'b.html'])
    assert.deepEqual([(await design(host, { folder }))?.design?.status, (await design(host, { folder }))?.design?.picked], ['picked', 'b.html'])
    await writeFile(at('a.html'), page('By hand', 'green'))
    assert.deepEqual(await undo(host, { folder, id: second, reply: 0, undone: false }), { ok: false, error: 'The same part of “A” was changed later: undo that change first.' })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('By hand', 'green'))
    await writeFile(at('a.html'), page('Pay', 'green'))

    // A different try at the first ask: its answer is undone, and the agent is asked again, told what it tried.
    said.length = 0
    const again = await rethink(host, { folder, id: first })
    assert.ok(again.ok)
    assert.equal(again.ok && again.sent, 'maker')
    assert.equal(await readFile(at('a.html'), 'utf8'), page('Pay', 'first'))
    const tried = await thread(first)
    assert.ok(tried.replies[0]!.undone)
    assert.deepEqual([tried.replies[1]!.rethink, tried.replies[1]!.kept, tried.replies[1]!.text], [true, `comments/${first}/1`, 'Try this a different way.'])
    assert.equal((await design(host, { folder }))?.comments?.owed, 1, 'the thread owes an answer again')
    assert.match(said[0]!, /^Ana asked for another try at what they commented on the design "Pay" \(2026-12-10_pay\):\n\n> Make it green\n/)
    assert.match(said[0]!, /Your last try, which they did not keep:\n\n> It is green now\n/)
    assert.match(said[0]!, /That try is taken out of the boards\. Try a different way this time/)
    assert.match(said[0]!, new RegExp(`designs answer 2026-12-10_pay ${first} < answer\\.md`))
    assert.deepEqual(await rethink(host, { folder, id: first }), { ok: false, error: 'The agent has not answered yet.' })
    // The new try answered, and undone: back to before the try.
    await answers(first, page('Pay', 'teal'), undefined, 'Teal this time')
    assert.deepEqual(await undo(host, { folder, id: first, reply: 2, undone: true }), { ok: true })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('Pay', 'first'))

    // A reply in the thread is a word to the agent too: its answer is undone to before the reply.
    await undo(host, { folder, id: first, reply: 2, undone: false })
    const replied = await reply(host, { folder, id: first, text: 'Darker' })
    assert.equal(replied.ok && replied.comment.replies.at(-1)!.kept, `comments/${first}/2`)
    await answers(first, page('Pay', 'dark teal'), undefined, 'Darker')
    assert.deepEqual(await undo(host, { folder, id: first, reply: 4, undone: true }), { ok: true })
    assert.equal(await readFile(at('a.html'), 'utf8'), page('Pay', 'teal'))

    // A resolved thread is not tried again; a note has nothing to undo; a comment deleted takes what it kept with it.
    await resolve(host, { folder, id: second, resolved: true })
    assert.deepEqual(await rethink(host, { folder, id: second }), { ok: false, error: 'This thread is resolved: open it again first.' })
    const note = await comment(host, { folder, kind: 'note', board: 'a.html', marks: [], at: [0, 0], text: 'Hm' })
    assert.equal(note.ok && note.comment.kept, undefined)
    assert.equal((await rethink(host, { folder, id: note.ok ? note.comment.id : '' })).ok, false)
    await access(at(`comments/${second}/0/before/design.json`))
    assert.ok((await remove(host, { folder, id: second })).ok)
    await assert.rejects(access(at(`comments/${second}`)))
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("an edit made in a board by hand is written into the board's file, and the file's mark answered; an element not in the file as drawn, a board not of the design, are refused", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-hand-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    const folder = join(await dataDir(await dataScopeAt(root)), 'designs', '2026-12-10_pay')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'design.json'), JSON.stringify({ title: 'Pay', session: 'maker', boards: [{ file: 'a.html', title: 'A', w: 400, h: 300 }, { file: 'b.html', title: 'B', w: 400, h: 300 }] }))
    const page = '<!doctype html><html><head></head><body><h1>Pay now</h1><p>One</p><p>Two</p></body></html>'
    await writeFile(join(folder, 'a.html'), page)
    await writeFile(join(folder, 'stray.html'), page)
    const host = rpcHost({ root, settings: memorySettings() })
    const at = { folder: '2026-12-10_pay', file: 'a.html' }
    const h1 = { path: [0], tag: 'h1', said: 'Pay now' }
    const file = () => readFile(join(folder, 'a.html'), 'utf8')

    const before = (await design(host, { folder: at.folder }))?.written['a.html']
    const words = await hand(host, { ...at, element: h1, edit: { kind: 'words', text: 'Pay later' } })
    assert.ok(words.ok)
    assert.equal(await file(), page.replace('Pay now', 'Pay later'))
    // The marks are the ones the design is read with, before and after: the page that made the edit knows the file is as it left it.
    const read = await design(host, { folder: at.folder })
    assert.equal(words.ok && words.stamp, read?.written['a.html'])
    assert.equal(words.ok && words.was, before)
    assert.notEqual(before, read?.written['a.html'])

    const styled = await hand(host, { ...at, element: { ...h1, said: 'Pay later' }, edit: { kind: 'style', css: 'color: green' } })
    assert.ok(styled.ok)
    const moved = await hand(host, { ...at, element: { path: [2], tag: 'p', said: 'Two' }, edit: { kind: 'move', to: 0 } })
    assert.ok(moved.ok)
    assert.equal(await file(), '<!doctype html><html><head></head><body><p>Two</p><h1 style="color: green">Pay later</h1><p>One</p></body></html>')

    // The agent wrote the board otherwise: the next ask tells it which boards are no longer as it wrote them.
    const said: InboxLine[] = []
    const asking = rpcHost({ root, settings: memorySettings(), plugins: pluginsWithSessions({ list: async () => [sessionSummary()], steer: async (_run, line) => void said.push(line) }) })
    const asked = await comment(asking, { folder: at.folder, kind: 'ask', board: 'b.html', marks: [], at: [0, 0], text: 'Make B like A' })
    assert.ok(asked.ok && asked.sent === 'maker')
    const text = said[0]?.kind === 'message' ? said[0].text : ''
    assert.match(text, /\nChanged since you wrote it, by hand or by an undo: a\.html\. Get it as it is now before you change it \(`designs get 2026-12-10_pay`\), and keep what they changed\.\n/)
    assert.match(text.split('\n').at(-1)!, /designs answer 2026-12-10_pay \S+ < answer\.md/, 'how to answer stays its last line')

    // The page saw other words than the file has: its script drew them, or the agent rewrote the board meanwhile.
    const stale = await hand(host, { ...at, element: h1, edit: { kind: 'words', text: 'x' } })
    assert.ok(!stale.ok && /Cannot edit this part by hand/.test(stale.error))
    const refused = async (input: Parameters<typeof hand>[1], error: RegExp | string) => {
      const done = await hand(host, input)
      assert.ok(!done.ok, JSON.stringify(input))
      assert.match(done.error, typeof error === 'string' ? new RegExp(error) : error)
    }
    await refused({ ...at, file: 'stray.html', element: h1, edit: { kind: 'words', text: 'x' } }, 'No such board')
    await refused({ ...at, file: 'b.html', element: h1, edit: { kind: 'words', text: 'x' } }, 'not written yet')
    await refused({ ...at, file: '../a.html', element: h1, edit: { kind: 'words', text: 'x' } }, 'No such board')
    await refused({ folder: '../x', file: 'a.html', element: h1, edit: { kind: 'words', text: 'x' } }, 'No such board')
    await refused({ ...at, element: { path: ['0'], tag: 'h1', said: '' }, edit: { kind: 'words', text: 'x' } }, 'Could not save this edit')
    await refused({ ...at, element: { path: [0], tag: 'p', said: 'Two' }, edit: { kind: 'script', text: 'x' } }, 'Could not save this edit')
    assert.equal(await readFile(join(folder, 'stray.html'), 'utf8'), page)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
