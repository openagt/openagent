import { projectSessions } from '@openagt/sessions'
import { keepImage } from '@openagt/agent-driver'
import { errorMessage, nodeGitRunner } from '@openagt/git'
import { gitAccountsOf, type HostPerson } from '@openagt/git/plugin'
import { act, live, read, type RpcHost } from '@openagt/ui/rpc'
import { dataScopeAt, dataDir, writeData } from '@openagt/local-data'
import { readFile } from 'node:fs/promises'
import { askPage, askSize, askText, replyText, rethinkText } from './ask.js'
import { addBlankBoard, newDesign } from './blank.js'
import { isFirstBoard } from './sizes.js'
import * as boardsOf from './boards.js'
import { boardsByHand, noteByHand } from './byhand.js'
import { pickedElement, withBridge } from './bridge.js'
import { changeComment, commentId, readComments, removeComment, writeComments } from './comments.js'
import { DESIGN_FILE, DesignError, isBoardFile, isDesignFolder, isPageId, MAX_BOARD_BYTES, type Board, type Design, type DesignRead } from './design.js'
import { handEdit, handEditOf, handTargetOf } from './hand.js'
import { EXPORTS, exportDesign, type ExportAs } from './export.js'
import * as pagesOf from './pages.js'
import { shootBoard } from './picture.js'
import { sessionPuts, type SessionPut } from './puts.js'
import { boardMark, designPath, isThere, readDesign, readDesignFile, readDesigns } from './read.js'
import { thumbSide } from './thumb-sides.js'
import { thumbs, type Thumb } from './thumbs.js'
import { asksOf, keptAt, marksOf, owed, stateOf, type Asked, type Comment, type Reply, type SeenComment, type Writer } from './thread.js'
import { carry, isKept, keepBoards, keptIn } from './undo.js'
import { designIn, pickBoard, writeDesignFile } from './write.js'

// The designs' server part (`@openagt/ui/rpc`): what the Designs page, a design open, a
// session's Designs tab and the chat's cards read, cheap enough to poll; the pick; and the
// comments, an ask sent to the session that made the design, its answer undone or asked again a
// different way; and an edit a person made in a board by hand, written into the board's file.
// Every design is read from the
// project's data on this computer. What a caller sends is checked here, whatever its type says: it
// comes from a page.

const isSessionId = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]+$/.test(value) && !value.startsWith('.')

/** The project's data: its directory in the person's folder. */
const dataOf = async (host: RpcHost): Promise<string> => dataDir(await dataScopeAt(host.root, nodeGitRunner()))

/** The accounts behind these commit emails at the project's git host, each with its picture: an email the host knows nobody for is left out. */
export const people = read(async (host, { emails }: { emails: string[] }): Promise<HostPerson[]> => (Array.isArray(emails) ? gitAccountsOf(host.plugins).people(host.root, emails.filter(email => typeof email === 'string')) : []))

/** Every design of the project, the newest first. */
export const list = read(async (host): Promise<DesignRead[]> => readDesigns(await dataOf(host)))

/** The designs session `sessionId` made, and those of another session it put a file of: what its Designs tab shows. */
export const session = read(async (host, input: { sessionId: string }): Promise<DesignRead[]> => {
  if (!isSessionId(input.sessionId)) return []
  const data = await dataOf(host)
  const put = new Set((await sessionPuts(data, input.sessionId)).map(each => each.folder))
  return (await readDesigns(data)).filter(design => design.design?.session === input.sessionId || put.has(design.folder))
})

/** The files of the project's designs session `sessionId` put, and when, the oldest first: what its chat draws a design's card by, under the step that ran then. */
export const puts = read(async (host, input: { sessionId: string }): Promise<SessionPut[]> => (isSessionId(input.sessionId) ? sessionPuts(await dataOf(host), input.sessionId) : []))

/** The file a design's live room is kept in (`room`): what its pages share, beside its boards. */
export const LIVE_FILE = 'live.yjs'

/**
 * A design's live room, by its folder: every page open on the design is in it, and sees where the
 * others are. None for a folder that is no design of the project's.
 */
export const room = live(async (host, input) => {
  if (typeof input.room !== 'string' || !isDesignFolder(input.room)) return undefined
  const data = await dataOf(host)
  return isThere(await readDesign(data, input.room)) ? { file: designPath(data, input.room, LIVE_FILE) } : undefined
})

/** One design; null when the project has no such design. */
export const design = read(async (host, input: { folder: string }): Promise<DesignRead | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return null
  const found = await readDesign(await dataOf(host), input.folder)
  return isThere(found) ? found : null
})

/** One board's HTML, to draw in a sandboxed frame; null when it is not written, or weighs more than a board may. */
export const board = read(async (host, input: { folder: string; file: string }): Promise<{ html: string } | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.file !== 'string' || !isBoardFile(input.file)) return null
  const html = await readDesignFile(await dataOf(host), input.folder, input.file)
  return html === undefined ? null : { html }
})

/** The widest and the tallest a page board's picture is drawn, and the narrowest. */
const PICTURE = { least: 200, widest: 4_000, tallest: 8_000 }

/**
 * A design as one file to keep, in base64, for the page to download: a PNG of every board as on the
 * canvas, a PDF with a page per board, or a zip of its HTML files (`exportDesign`). The boards are
 * in the views the page shows them in (`states`, by file); of a design of several pages, a PNG has
 * the boards of the one the page shows (`page`), the others every page's. Chrome of this computer
 * draws the first two.
 */
export const exported = read(async (host, input: { folder: string; as: ExportAs; states?: Record<string, string>; page?: string }): Promise<{ ok: true; name: string; type: string; data: string } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || !EXPORTS.includes(input.as)) return { ok: false, error: 'No such design.' }
  const data = await dataOf(host)
  const design = await designIn(data, input.folder).catch(() => undefined)
  if (!design) return { ok: false, error: 'No such design.' }
  try {
    const made = await exportDesign(data, input.folder, design, input.as, { states: typeof input.states === 'object' && input.states !== null ? input.states : {}, page: isPageId(input.page) ? input.page : undefined })
    return { ok: true, name: made.name, type: made.type, data: made.bytes.toString('base64') }
  } catch (err) {
    return { ok: false, error: `Could not make the file: ${errorMessage(err)}` }
  }
})

/** The size a board's picture is drawn at: a fixed board's own; a page board's the width and height asked, as the page shows it, within bounds. */
export function pictureSize(board: Board, asked: { width?: unknown; height?: unknown }): { w: number; h: number } {
  if (!board.page) return { w: board.w, h: board.h }
  const within = (value: unknown, unsaid: number, most: number) => Math.round(Math.min(most, Math.max(PICTURE.least, typeof value === 'number' && Number.isFinite(value) ? value : unsaid)))
  return { w: within(asked.width, board.w, PICTURE.widest), h: within(asked.height, board.h, PICTURE.tallest) }
}

/**
 * A board's picture, a PNG in base64: the board as put, in the state asked, drawn by a Chrome of
 * this computer, for the page to download or copy. A page board is drawn at the width and height
 * the page shows it at.
 */
export const picture = read(async (host, input: { folder: string; file: string; state?: string; width?: number; height?: number }): Promise<{ ok: true; png: string } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.file !== 'string' || !isBoardFile(input.file)) return { ok: false, error: 'No such board.' }
  const data = await dataOf(host)
  const board = (await designIn(data, input.folder).catch(() => undefined))?.boards.find(each => each.file === input.file)
  if (!board) return { ok: false, error: 'No such board.' }
  const html = await readDesignFile(data, input.folder, board.file)
  if (html === undefined) return { ok: false, error: 'The board is not written yet.' }
  try {
    return { ok: true, png: (await shootBoard(withBridge(html, stateOf(input.state)), pictureSize(board, input))).toString('base64') }
  } catch (err) {
    return { ok: false, error: `Could not draw the board: ${errorMessage(err)}` }
  }
})

const pictures = thumbs()

/**
 * A board's small picture, for a design's card to show at once (`thumbs.ts`), its longest side
 * `side` pixels, the length the card shows it at, rounded up to a step (`thumb-sides.ts`): drawn
 * once per change of the board, and kept on this computer. One of the board as it was before, or of
 * another size, is answered, `stale`, while the new one is drawn: asked again as `fresh`, that one
 * is waited for. Null when there is none to have (no Chrome on this computer, say): the card draws
 * the board's page itself.
 */
export const thumb = read(async (host, input: { folder: string; file: string; side: number; fresh?: boolean }): Promise<Thumb | null> => {
  if (!boardOf(input)) return null
  return pictures.of(await dataOf(host), input.folder, input.file, thumbSide(Number(input.side)), input.fresh === true)
})

/**
 * A board's small picture a card not shown yet will ask for, `side` long, as {@link thumb}: drawn
 * now, in the background, so it is there when the card is. Nothing is answered.
 */
export const thumbAhead = read(async (host, input: { folder: string; file: string; side: number }): Promise<void> => {
  if (boardOf(input)) void pictures.ahead(await dataOf(host), input.folder, input.file, thumbSide(Number(input.side))).catch(() => {})
})

/** Pick one board of a design, by its file: written in its `design.json`. */
export const pick = act(async (host, input: { folder: string; board: string }): Promise<{ ok: true; design: Design } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.board !== 'string') return { ok: false, error: 'No such design.' }
  let picked: Design | undefined
  let refused: string | undefined
  const written = await writeData(
    await dataScopeAt(host.root, nodeGitRunner()),
    async data => {
      try {
        picked = await pickBoard(data, input.folder, input.board)
      } catch (err) {
        if (!(err instanceof DesignError)) throw err
        refused = err.message
      }
    },
  )
  if (!written.ok) return written
  return picked ? { ok: true, design: picked } : { ok: false, error: refused ?? `No ${DESIGN_FILE} to pick in.` }
})

/**
 * What a person does to a design's boards from the canvas (`boards.ts`): give one another title,
 * make a copy of one, delete one, and put a deleted one back. Anyone on the design may, as anyone
 * may change a board by hand. Each answers the design as it is then.
 */
type BoardsChanged = { ok: true; design: Design } | { ok: false; error: string }
const boardOf = (input: { folder: string; file: string }): boolean => typeof input.folder === 'string' && isDesignFolder(input.folder) && typeof input.file === 'string' && isBoardFile(input.file)
const boards = async (host: RpcHost, input: { folder: string; file: string }, op: (data: string) => Promise<Design>): Promise<BoardsChanged> => {
  if (!boardOf(input)) return { ok: false, error: 'No such board.' }
  const written = await change(host, op)
  return written.ok ? { ok: true, design: written.value } : written
}
export const renameBoard = act(async (host, input: { folder: string; file: string; title: string }): Promise<BoardsChanged> => (typeof input.title !== 'string' ? { ok: false, error: 'A board has a title.' } : boards(host, input, data => boardsOf.renameBoard(data, input.folder, input.file, input.title))))
export const duplicateBoard = act(async (host, input: { folder: string; file: string }): Promise<({ ok: true; design: Design; copy: string }) | { ok: false; error: string }> => {
  let copy = ''
  const done = await boards(host, input, async data => {
    const made = await boardsOf.duplicateBoard(data, input.folder, input.file)
    copy = made.copy.file
    return made.design
  })
  return done.ok ? { ...done, copy } : done
})
export const deleteBoard = act(async (host, input: { folder: string; file: string }): Promise<BoardsChanged> => boards(host, input, data => boardsOf.deleteBoard(data, input.folder, input.file)))
export const restoreBoard = act(async (host, input: { folder: string; file: string }): Promise<BoardsChanged> => boards(host, input, data => boardsOf.restoreBoard(data, input.folder, input.file)))

/**
 * What a person does to a design's pages from the Pages menu (`pages.ts`): add one, give one
 * another title, make a copy of one with its boards, move one in their order, delete one with its
 * boards, and put a deleted one back. Anyone on the design may. Each answers the design as it is
 * then; adding and copying, the new page's id too.
 */
const pages = async <T>(host: RpcHost, input: { folder: string; page?: string }, op: (data: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return { ok: false, error: 'No such design.' }
  if ('page' in input && !isPageId(input.page)) return { ok: false, error: 'No such page.' }
  return change(host, op)
}
type PageMade = { ok: true; design: Design; page: string } | { ok: false; error: string }
const made = (done: { ok: true; value: { design: Design; page: string } } | { ok: false; error: string }): PageMade => (done.ok ? { ok: true, ...done.value } : done)
const paged = (done: { ok: true; value: Design } | { ok: false; error: string }): BoardsChanged => (done.ok ? { ok: true, design: done.value } : done)
export const addPage = act(async (host, input: { folder: string }): Promise<PageMade> => made(await pages(host, input, data => pagesOf.addPage(data, input.folder))))
export const duplicatePage = act(async (host, input: { folder: string; page: string }): Promise<PageMade> => made(await pages(host, input, data => pagesOf.duplicatePage(data, input.folder, input.page))))
export const renamePage = act(async (host, input: { folder: string; page: string; title: string }): Promise<BoardsChanged> => (typeof input.title !== 'string' ? { ok: false, error: 'A page has a title.' } : paged(await pages(host, input, data => pagesOf.renamePage(data, input.folder, input.page, input.title)))))
export const movePage = act(async (host, input: { folder: string; page: string; to: number }): Promise<BoardsChanged> => (Number.isFinite(input.to) ? paged(await pages(host, input, data => pagesOf.movePage(data, input.folder, input.page, input.to))) : { ok: false, error: 'No such place.' }))
export const deletePage = act(async (host, input: { folder: string; page: string }): Promise<BoardsChanged> => paged(await pages(host, input, data => pagesOf.deletePage(data, input.folder, input.page))))
export const restorePage = act(async (host, input: { folder: string; page: string }): Promise<BoardsChanged> => paged(await pages(host, input, data => pagesOf.restorePage(data, input.folder, input.page))))

/** The longest a comment, or a reply, is. */
const MAX_TEXT = 10_000

/** A change of the project's data, one at a time per project; a design that is wrong said in words. */
async function change<T>(host: RpcHost, op: (data: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  let value: T | undefined
  let refused: string | undefined
  const written = await writeData(
    await dataScopeAt(host.root, nodeGitRunner()),
    async data => {
      try {
        value = await op(data)
      } catch (err) {
        if (!(err instanceof DesignError)) throw err
        refused = err.message
      }
    },
  )
  if (!written.ok) return written
  return refused !== undefined ? { ok: false, error: refused } : { ok: true, value: value as T }
}

/** Who writes: the caller on a computer shared by a team, else the person's own name and email in git. */
async function writerOf(host: RpcHost): Promise<Writer> {
  if (host.caller) return { name: host.caller.name ?? host.caller.login, login: host.caller.login, ...(host.caller.avatar !== undefined ? { avatar: host.caller.avatar } : {}) }
  const git = nodeGitRunner()
  const said = async (key: string) => (await git(['config', key], host.root).catch(() => '')).trim() || undefined
  const [name, email] = await Promise.all([said('user.name'), said('user.email')])
  return { name: name ?? email ?? 'Someone', ...(email !== undefined ? { email } : {}) }
}

/** What became of sending a comment to the agent: the session it went to; or the prompt of a session to start, the one that made the design being gone; or why it could not go. */
export interface Sending {
  /** The session it went to. */
  sent?: string
  /** No session of the design's is left: the page starts one with this. */
  start?: { prompt: string; title: string }
  /** Why it could not go to the session it was for. */
  unsent?: string
}

/**
 * Send `text` to the session the design's asks go to: the last one an ask of it went to that is
 * still on this computer, else the one that made it. A session that ended goes on with it; when
 * none is left, a new one is to be started with it, which the page does.
 */
async function send(host: RpcHost, design: Design, comments: readonly Comment[], text: string, images: string[]): Promise<Sending> {
  const sent = comments
    .flatMap(comment => (comment.sessions ?? []).map(session => ({ session, at: comment.replies.at(-1)?.at ?? comment.made })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(each => each.session)
  for (const session of [...new Set([...sent, ...(design.session !== undefined ? [design.session] : [])])]) {
    if ((await projectSessions(host).sessions({ ids: [session] }).catch(() => [])).length === 0) continue
    try {
      await projectSessions(host).say(session, { kind: 'message', text, ...(images.length > 0 ? { images } : {}) })
      return { sent: session }
    } catch (err) {
      return { unsent: errorMessage(err) }
    }
  }
  return { start: { prompt: text, title: `Design: ${design.title}` } }
}

/**
 * Whether the caller wrote a comment. On a computer shared by a team, by their login; what was
 * written before the team was, by no login, is every owner's. On a computer of one person, every
 * comment is theirs.
 */
const wrote = (host: RpcHost, comment: Comment): boolean => (host.caller ? (comment.by.login !== undefined ? comment.by.login === host.caller.login : host.caller.owner) : true)

/** Whether the caller may delete a comment: their own, and an owner of the team anyone's. */
const mayRemove = (host: RpcHost, comment: Comment): boolean => wrote(host, comment) || host.caller?.owner === true

/** A design's comments, the oldest first, each with what the caller may do with it. */
export const comments = read(async (host, input: { folder: string }): Promise<SeenComment[]> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return []
  return (await readComments(await dataOf(host), input.folder)).map(comment => ({ ...comment, ...(wrote(host, comment) ? { mine: true as const } : {}), ...(mayRemove(host, comment) ? { removable: true as const } : {}) }))
})

/** What a comment is sent as. */
export interface NewComment {
  folder: string
  kind: 'ask' | 'note'
  /** The board, by its file; none for a note on the canvas. */
  board?: string
  /** The page a note on the canvas is on, by its id. */
  on?: string
  text: string
  at: [number, number]
  state?: string
  width?: number
  element?: unknown
  marks?: unknown
  /** An ask of the whole design, not of the board it is kept with: from the bar at the canvas's foot, nothing pointed at. */
  whole?: boolean
}

/**
 * Make a comment on a board. An ask goes to the agent with a picture of the board as the person
 * saw it, the element ringed and what they drew over it; a note wakes nobody, and may be put on the
 * canvas beside the boards (no `board`).
 */
export const comment = act(async (host, input: NewComment): Promise<({ ok: true; comment: Comment } & Sending) | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return { ok: false, error: 'No such design.' }
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_TEXT) : ''
  const kind = input.kind === 'note' ? 'note' : 'ask'
  if (text === '') return { ok: false, error: kind === 'ask' ? 'Say what to change.' : 'The note says nothing.' }
  const data = await dataOf(host)
  const design = await designIn(data, input.folder).catch(() => undefined)
  if (!design) return { ok: false, error: 'No such design.' }
  const board = design.boards.find(each => each.file === input.board)
  // A note may stand on the canvas, on no board; an ask is about a board.
  const onCanvas = kind === 'note' && (input.board === undefined || input.board === '')
  if (!board && !onCanvas) return { ok: false, error: 'No such board.' }
  const at = Array.isArray(input.at) && input.at.every(n => typeof n === 'number' && Number.isFinite(n)) ? ([input.at[0], input.at[1]] as [number, number]) : ([0, 0] as [number, number])
  const element = pickedElement(input.element)
  const state = stateOf(input.state)
  const now = new Date()
  const id = commentId(now)
  const made: Comment = {
    id,
    kind,
    ...(board ? { board: board.file } : {}),
    ...(!board && design.pages?.some(page => page.id === input.on) ? { on: input.on } : {}),
    ...(board && state !== undefined ? { state } : {}),
    ...(board?.page && typeof input.width === 'number' && input.width > 0 ? { width: Math.round(input.width) } : {}),
    at,
    ...(board && element ? { element } : {}),
    ...(kind === 'ask' && !element && input.whole === true ? { whole: true as const } : {}),
    marks: marksOf(input.marks),
    by: await writerOf(host),
    made: now.toISOString(),
    text,
    // An ask keeps the boards as they were before it: what undoing its answer puts back.
    ...(kind === 'ask' ? { kept: keptAt(id, 0) } : {}),
    replies: [],
  }
  // The picture, drawn before the comment is written: Chrome takes a moment, the project's lock none of it.
  const shot = kind === 'ask' && board ? await pictureOf(data, input.folder, board, made).catch(() => undefined) : undefined
  const picture = shot !== undefined ? `comments/${made.id}.png` : undefined
  const written = await change(host, async at => {
    if (shot !== undefined) await writeDesignFile(at, input.folder, picture!, shot)
    if (made.kept !== undefined) await keepBoards(at, input.folder, keptIn(made.kept, 'before'))
    const all = [...(await readComments(at, input.folder)), { ...made, ...(picture !== undefined ? { picture } : {}) }]
    await writeComments(at, input.folder, all)
    return all
  })
  if (!written.ok) return written
  const saved = written.value.at(-1)!
  if (kind === 'note') return { ok: true, comment: saved }
  const kept = shot !== undefined ? await keepImage('image/png', shot).catch(() => undefined) : undefined
  const sending = await send(host, design, written.value, askText(design, input.folder, saved, picture !== undefined ? designPath(data, input.folder, picture) : undefined, await boardsByHand(data, input.folder)), kept?.ok ? [kept.name] : [])
  return { ok: true, ...(await noted(host, input.folder, saved, sending)) }
})

/** A picture of the board an ask is on, as the person saw it. */
async function pictureOf(data: string, folder: string, board: Design['boards'][number], made: Comment): Promise<Buffer | undefined> {
  const html = await readDesignFile(data, folder, board.file)
  return html === undefined ? undefined : shootBoard(askPage(html, made), askSize(board, made))
}

/** The comment as it is once sent: the session it went to, noted on it. */
async function noted(host: RpcHost, folder: string, comment: Comment, sending: Sending): Promise<{ comment: Comment } & Sending> {
  const to = sending.sent
  if (to === undefined) return { comment, ...sending }
  const recorded = await change(host, data => changeComment(data, folder, comment.id, sentTo(to)))
  return { comment: recorded.ok ? recorded.value : comment, ...sending }
}

const sentTo = (session: string) => (comment: Comment): Comment => ({ ...comment, sessions: [...(comment.sessions ?? []).filter(each => each !== session), session] })

/** Reply in a comment's thread: on an ask, the agent is sent the reply, and owes an answer again. */
export const reply = act(async (host, input: { folder: string; id: string; text: string }): Promise<({ ok: true; comment: Comment } & Sending) | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.id !== 'string') return { ok: false, error: 'No such comment.' }
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_TEXT) : ''
  if (text === '') return { ok: false, error: 'The reply says nothing.' }
  const by = await writerOf(host)
  const written = await change(host, async data => {
    // A reply on an ask is a word to the agent: the boards are kept as they were before it.
    const kept = await keptBefore(data, input.folder, input.id)
    const changed = await changeComment(data, input.folder, input.id, comment => ({ ...comment, replies: [...comment.replies, { by, at: new Date().toISOString(), text, ...(kept !== undefined ? { kept } : {}) }] }))
    return { changed, all: await readComments(data, input.folder), design: await designIn(data, input.folder) }
  })
  if (!written.ok) return written
  const { changed, all, design } = written.value
  if (changed.kind === 'note' || !design) return { ok: true, comment: changed }
  return { ok: true, ...(await noted(host, input.folder, changed, await send(host, design, all, replyText(design, input.folder, changed, text, by.name, await boardsByHand(await dataOf(host), input.folder)), []))) }
})

/** Keep the boards as they are before the next word of an ask's thread, and answer where; none for a note, or no such comment. */
async function keptBefore(data: string, folder: string, id: string): Promise<string | undefined> {
  const comment = (await readComments(data, folder)).find(each => each.id === id)
  if (comment?.kind !== 'ask') return undefined
  const kept = keptAt(comment.id, 1 + comment.replies.filter(reply => !reply.agent).length)
  await keepBoards(data, folder, keptIn(kept, 'before'))
  return kept
}

/** Note that a comment went to the session the page started for it, the one that made the design being gone. */
export const started = act(async (host, input: { folder: string; id: string; session: string }): Promise<{ ok: true; comment: Comment } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.id !== 'string' || !isSessionId(input.session)) return { ok: false, error: 'No such comment.' }
  const written = await change(host, data => changeComment(data, input.folder, input.id, sentTo(input.session)))
  return written.ok ? { ok: true, comment: written.value } : written
})

/** What changing a thread answers: the comment as written, or why not. */
type Changed = { ok: true; comment: Comment } | { ok: false; error: string }

const named = (input: { folder: string; id: string }): boolean => typeof input.folder === 'string' && isDesignFolder(input.folder) && typeof input.id === 'string'

/** Resolve a comment's thread, or open it again: anyone on the design may. Resolved, an ask waits on nobody. */
export const resolve = act(async (host, input: { folder: string; id: string; resolved: boolean }): Promise<Changed> => {
  if (!named(input)) return { ok: false, error: 'No such comment.' }
  const by = await writerOf(host)
  const written = await change(host, data =>
    changeComment(data, input.folder, input.id, comment => {
      const { resolved: _was, ...rest } = comment
      return input.resolved === true ? { ...rest, resolved: { by, at: new Date().toISOString() } } : rest
    }),
  )
  return written.ok ? { ok: true, comment: written.value } : written
})

/** Change a comment's words: who wrote it may. What the agent was sent stays as sent; the thread says it was edited. */
export const edit = act(async (host, input: { folder: string; id: string; text: string }): Promise<Changed> => {
  if (!named(input)) return { ok: false, error: 'No such comment.' }
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_TEXT) : ''
  if (text === '') return { ok: false, error: 'The comment says nothing.' }
  const written = await change(host, data =>
    changeComment(data, input.folder, input.id, comment => {
      if (!wrote(host, comment)) throw new DesignError('Only the author of a comment can edit it.')
      return comment.text === text ? comment : { ...comment, text, edited: new Date().toISOString() }
    }),
  )
  return written.ok ? { ok: true, comment: written.value } : written
})

/** Delete a comment, its thread with it: who wrote it may, and the team's owner. */
export const remove = act(async (host, input: { folder: string; id: string }): Promise<Changed> => {
  if (!named(input)) return { ok: false, error: 'No such comment.' }
  const written = await change(host, data =>
    removeComment(data, input.folder, input.id, comment => {
      if (!mayRemove(host, comment)) throw new DesignError('Only the author of a comment, or an owner of the team, can delete it.')
    }),
  )
  return written.ok ? { ok: true, comment: written.value } : written
})

/**
 * Undo an answer: take its change back out of the boards as they are now, and only its own: what
 * was changed since, by a later answer or by hand, stays. The answer says it is undone.
 */
async function undoIn(data: string, folder: string, id: string, replyAt: number, by: Writer): Promise<void> {
  const all = await readComments(data, folder)
  const { ask } = answerIn(all, id, replyAt)
  if (ask.answer.reply.undone) throw new DesignError('This answer is undone already.')
  await carry(data, folder, keptIn(ask.kept, 'after'), keptIn(ask.kept, 'before'))
  await writeComments(data, folder, withReply(all, id, replyAt, reply => ({ ...reply, undone: { by, at: new Date().toISOString() } })))
}

/** Take an undo back: the answer's change put in again, over what was changed since. */
async function redoIn(data: string, folder: string, id: string, replyAt: number): Promise<void> {
  const all = await readComments(data, folder)
  const { ask } = answerIn(all, id, replyAt)
  if (!ask.answer.reply.undone) throw new DesignError('This answer is not undone.')
  await carry(data, folder, keptIn(ask.kept, 'before'), keptIn(ask.kept, 'after'))
  await writeComments(
    data,
    folder,
    withReply(all, id, replyAt, reply => {
      const { undone: _undone, ...stands } = reply
      return stands
    }),
  )
}

/** The ask an answer of a thread answers, with where the boards were kept around it. */
function answerIn(all: readonly Comment[], id: string, replyAt: number): { ask: Asked & { answer: NonNullable<Asked['answer']>; kept: string } } {
  const comment = all.find(each => each.id === id)
  const ask = comment && asksOf(comment).find(each => each.answer?.at === replyAt)
  if (!ask?.answer) throw new DesignError('No such answer.')
  if (!isKept(ask.kept)) throw new DesignError('This answer cannot be undone or redone: no copy of the boards was kept.')
  return { ask: { ...ask, answer: ask.answer, kept: ask.kept } }
}

/** The comments, with reply `at` of comment `id` changed by `change`. */
const withReply = (all: readonly Comment[], id: string, at: number, change: (reply: Reply) => Reply): Comment[] => all.map(each => (each.id === id ? { ...each, replies: each.replies.map((reply, n) => (n === at ? change(reply) : reply)) } : each))

/**
 * Undo the agent's answer `reply` of a thread (its place among the replies), or take that undo
 * back (`undone: false`). Anyone on the design may, as anyone may ask the agent to change it.
 */
export const undo = act(async (host, input: { folder: string; id: string; reply: number; undone: boolean }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (!named(input) || !Number.isInteger(input.reply)) return { ok: false, error: 'No such answer.' }
  const by = await writerOf(host)
  const written = await change(host, data => (input.undone === false ? redoIn(data, input.folder, input.id, input.reply) : undoIn(data, input.folder, input.id, input.reply, by)))
  return written.ok ? { ok: true } : written
})

/** What a call for a different try says in its thread. */
export const RETHINK_WORDS = 'Try this a different way.'

/**
 * Ask the agent for a different try at an ask it answered: its last try is undone (the boards back
 * as they were before it, when they were kept), and the ask goes to the agent again with what it
 * answered, as a new word of the thread, which owes an answer again.
 */
export const rethink = act(async (host, input: { folder: string; id: string }): Promise<({ ok: true; comment: Comment } & Sending) | { ok: false; error: string }> => {
  if (!named(input)) return { ok: false, error: 'No such comment.' }
  const by = await writerOf(host)
  const written = await change(host, async data => {
    const design = await designIn(data, input.folder)
    const before = (await readComments(data, input.folder)).find(each => each.id === input.id)
    const asks = before ? asksOf(before) : []
    const last = asks.at(-1)
    if (!design || !before || !last) throw new DesignError('Could not find this request: it may have been deleted.')
    if (before.resolved) throw new DesignError('This thread is resolved: open it again first.')
    if (!last.answer) throw new DesignError(owed(before) ? 'The agent has not answered yet.' : 'No answer to try again.')
    const restored = last.answer.reply.undone !== undefined || isKept(last.kept)
    if (!last.answer.reply.undone && isKept(last.kept)) await undoIn(data, input.folder, input.id, last.answer.at, by)
    const kept = await keptBefore(data, input.folder, input.id)
    const changed = await changeComment(data, input.folder, input.id, comment => ({ ...comment, replies: [...comment.replies, { by, at: new Date().toISOString(), text: RETHINK_WORDS, rethink: true as const, ...(kept !== undefined ? { kept } : {}) }] }))
    // The words tried again: the person's own last ones, not an earlier call for another try.
    const said = asks.filter(each => !each.rethink).at(-1)!
    const shot = changed.picture !== undefined && /^comments\/[\w.-]+\.png$/.test(changed.picture) ? await readFile(designPath(data, input.folder, changed.picture)).catch(() => undefined) : undefined
    return { changed, all: await readComments(data, input.folder), design, said, answer: last.answer.reply.text, restored, shot, picture: shot !== undefined ? designPath(data, input.folder, changed.picture!) : undefined }
  })
  if (!written.ok) return written
  const { changed, all, design, said, answer, restored, shot, picture } = written.value
  const kept = shot !== undefined ? await keepImage('image/png', shot).catch(() => undefined) : undefined
  const text = rethinkText(design, input.folder, changed, { text: said.text, by: said.by.name }, answer, by.name, restored, picture, await boardsByHand(await dataOf(host), input.folder))
  return { ok: true, ...(await noted(host, input.folder, changed, await send(host, design, all, text, kept?.ok ? [kept.name] : []))) }
})

/**
 * Write an edit a person made in a board by hand into the board's file: an element's words, its
 * own CSS, or its place among its siblings (`hand.ts`), and note the board as changed by hand, for
 * the agent (`byhand.ts`). Anyone on the design may, as anyone may ask
 * the agent to change it. Answers the mark the board's file had before and has then
 * (`DesignRead.written`): the page that made the edit shows it already, and does not draw the board
 * again for it, unless the file was not as the page had it (someone else wrote it meanwhile).
 */
export const hand = act(async (host, input: { folder: string; file: string; element: unknown; edit: unknown }): Promise<{ ok: true; stamp: string; was: string } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.file !== 'string' || !isBoardFile(input.file)) return { ok: false, error: 'No such board.' }
  const target = handTargetOf(input.element)
  const edit = handEditOf(input.edit)
  if (!target || !edit) return { ok: false, error: 'Could not save this edit: it is too long, or its link runs a script.' }
  const written = await change(host, async data => {
    const design = await designIn(data, input.folder)
    if (!design?.boards.some(each => each.file === input.file)) throw new DesignError('No such board.')
    const html = await readDesignFile(data, input.folder, input.file)
    if (html === undefined) throw new DesignError('The board is not written yet.')
    const was = (await boardMark(data, input.folder, input.file)) ?? ''
    const next = handEdit(html, target, edit)
    if (Buffer.byteLength(next) > MAX_BOARD_BYTES) throw new DesignError('Could not save this edit: it makes the board too large.')
    if (next !== html) {
      await writeDesignFile(data, input.folder, input.file, next)
      // The agent wrote this board otherwise: it is told so, with the next ask.
      await noteByHand(data, input.folder, input.file)
    }
    return { was, stamp: (await boardMark(data, input.folder, input.file)) ?? '' }
  })
  return written.ok ? { ok: true, ...written.value } : written
})

/**
 * Start an empty design, as a person does from the Designs page: its folder, to open. Its first
 * board is the person's to choose (`addBoard`), and what goes on it theirs to ask the agent.
 */
export const create = act(async (host): Promise<{ ok: true; folder: string } | { ok: false; error: string }> => {
  const by = await writerOf(host)
  const written = await change(host, data => newDesign(data, by.login ?? by.name))
  return written.ok ? { ok: true, folder: written.value } : written
})

/** Add a blank board of the size the person chose (`FIRST_BOARDS`) to a design: the design as written, and the board's file. */
export const addBoard = act(async (host, input: { folder: string; kind: string; on?: string }): Promise<{ ok: true; design: Design; file: string } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || !isFirstBoard(input.kind) || (input.on !== undefined && !isPageId(input.on))) return { ok: false, error: 'No such design.' }
  const { kind, on } = input
  const written = await change(host, data => addBlankBoard(data, input.folder, kind, on))
  return written.ok ? { ok: true, design: written.value.design, file: written.value.board.file } : written
})
