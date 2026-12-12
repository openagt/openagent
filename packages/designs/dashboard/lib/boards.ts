import type { ModuleHost } from '@openagt/ui/module'
import { designsClient } from './client.js'

// What a person does to a design's boards from a board's menu on the canvas: give one another
// title, make a copy of one, delete one, and put a deleted one back (⌘Z). Each is written into the
// design by the server, and the design read again, so the canvas draws it.

export type BoardDone = { ok: true } | { ok: false; error: string }

export interface BoardActs {
  rename(file: string, title: string): Promise<BoardDone>
  /** Answers the copy's file. */
  duplicate(file: string): Promise<{ ok: true; copy: string } | { ok: false; error: string }>
  remove(file: string): Promise<BoardDone>
  /** Put a deleted board back, where it stood. */
  restore(file: string): Promise<BoardDone>
}

export function boardActs(host: Pick<ModuleHost, 'call'>, projectId: string, folder: string, reload: () => unknown): BoardActs {
  const client = designsClient(host)
  const then = async <T extends { ok: boolean }>(doing: Promise<T>): Promise<T> => {
    const done = await doing
    if (done.ok) await reload()
    return done
  }
  return {
    rename: (file, title) => then(client.renameBoard(projectId, { folder, file, title })),
    duplicate: file => then(client.duplicateBoard(projectId, { folder, file })),
    remove: file => then(client.deleteBoard(projectId, { folder, file })),
    restore: file => then(client.restoreBoard(projectId, { folder, file })),
  }
}
