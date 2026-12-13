import type { ModuleHost } from '@openagt/ui/module'
import type { CanvasPage } from '../../src/design.js'
import type { Comment } from '../../src/thread.js'
import type { BoardDone } from './boards.js'
import { designsClient } from './client.js'

// What a person does to a design's pages from the Pages menu: add one, give one another title,
// make a copy of one with its boards, move one in their order, delete one with its boards, and put
// a deleted one back (⌘Z). Each is written into the design by the server, and the design read
// again, so the menu and the canvas draw it. And which comments' pins a page shows.

/**
 * Whether a comment's pin is drawn on page `page` of a design: on a board, the canvas draws it with
 * its board; a note beside the boards is on its own page, the first when it names none.
 */
export function pinnedOn(pages: readonly CanvasPage[], page: string, comment: Pick<Comment, 'board' | 'whole' | 'on'>): boolean {
  return comment.board !== undefined || comment.whole === true || (pages.find(each => each.id === comment.on) ?? pages[0])?.id === page
}

/** A page made: its id. */
export type PageMade = { ok: true; page: string } | { ok: false; error: string }

export interface PageActs {
  /** A new page, the last, with no board. */
  add(): Promise<PageMade>
  rename(page: string, title: string): Promise<BoardDone>
  duplicate(page: string): Promise<PageMade>
  /** To a place in the pages' order, counted from 0. */
  move(page: string, to: number): Promise<BoardDone>
  remove(page: string): Promise<BoardDone>
  /** Put a deleted page back, and its boards, where they stood. */
  restore(page: string): Promise<BoardDone>
}

export function pageActs(host: Pick<ModuleHost, 'call'>, projectId: string, folder: string, reload: () => unknown): PageActs {
  const client = designsClient(host)
  const then = async <T extends { ok: boolean }>(doing: Promise<T>): Promise<T> => {
    const done = await doing
    if (done.ok) await reload()
    return done
  }
  return {
    add: () => then(client.addPage(projectId, { folder })),
    rename: (page, title) => then(client.renamePage(projectId, { folder, page, title })),
    duplicate: page => then(client.duplicatePage(projectId, { folder, page })),
    move: (page, to) => then(client.movePage(projectId, { folder, page, to })),
    remove: page => then(client.deletePage(projectId, { folder, page })),
    restore: page => then(client.restorePage(projectId, { folder, page })),
  }
}
