import { useEffect, useState } from 'react'
import { rpcClient, type ModuleHost } from '@openagt/ui/module'
import type * as Server from '../../src/server.js'
import { withFontSheets, withoutFontSheets } from './fonts.js'

// The module's reads of its server part (`../../src/server.ts`), and the boards' HTML, each read
// once per change of its file and kept for the page's life: a card, the canvas and the pane share it.
// A board's page is made ready to draw here (`fonts.ts`): the stylesheets of its web fonts read once
// by this page, not once by every board; a card's picture with none.

export const designsClient = (host: Pick<ModuleHost, 'call'>) => rpcClient<typeof Server>(host)

/** A board's file, as the reads name it: its project and design, and the mark its file had. */
export interface BoardAt {
  projectId: string
  folder: string
  file: string
  /** The mark the file had when its design was read: a new one reads it again. None: not written yet. */
  stamp?: string | undefined
}

/** The boards read, by their file and its mark; capped, the oldest going first. */
const htmls = new Map<string, Promise<string | null>>()
const HTMLS_MAX = 200

/** A board's HTML, read once per mark; `null` when it is not there. */
export function boardHtml(host: Pick<ModuleHost, 'call'>, at: BoardAt): Promise<string | null> {
  const key = JSON.stringify([at.projectId, at.folder, at.file, at.stamp ?? ''])
  let html = htmls.get(key)
  if (!html) {
    html = designsClient(host)
      .board(at.projectId, { folder: at.folder, file: at.file })
      .then(read => read?.html ?? null)
    // A read that failed is asked again by the next one.
    html.catch(() => htmls.delete(key))
    htmls.set(key, html)
    if (htmls.size > HTMLS_MAX) htmls.delete(htmls.keys().next().value!)
  }
  return html
}

/**
 * A board's page, ready to draw: as a board (`board`), its file's HTML with its web fonts'
 * stylesheets in it; as a card's small picture (`picture`), with no web font. The last one read
 * stays while a newer one is read, so a board being rewritten does not blink.
 */
export function useBoardHtml(host: Pick<ModuleHost, 'call'>, at: BoardAt | undefined, as: 'board' | 'picture' = 'board'): string | null | undefined {
  const [html, setHtml] = useState<string | null | undefined>(undefined)
  const key = at === undefined || at.stamp === undefined ? undefined : JSON.stringify([at.projectId, at.folder, at.file, at.stamp, as])
  useEffect(() => {
    if (at === undefined || at.stamp === undefined) return setHtml(undefined)
    let live = true
    boardHtml(host, at)
      .then(read => (read === null ? null : as === 'picture' ? withoutFontSheets(read) : withFontSheets(read)))
      .then(
        read => live && setHtml(read),
        () => {},
      )
    return () => {
      live = false
    }
    // `key` says all of `at` that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return html
}
