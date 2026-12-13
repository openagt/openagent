import { useEffect, useState } from 'react'
import { rpcClient, type ModuleHost } from '@openagt/ui/module'
import type { Board } from '../../src/design.js'
import type * as Server from '../../src/server.js'
import { withFontSheets, withoutFontSheets } from './fonts.js'

// The module's reads of its server part (`../../src/server.ts`), and the boards' HTML, each read
// once per change of its file and kept for the page's life: a card, the canvas and the pane share it.
// A board's page is made ready to draw here (`fonts.ts`): the stylesheets of its web fonts read once
// by this page, not once by every board; a card's picture with none. A card shows a board's small
// picture, which the server draws and keeps (`../../src/thumbs.ts`), read here once per change too.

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

/** A board's small picture as read: an address an `<img>` shows, and, when it is of the board as it was before, the one of the board as it is now, on its way. */
interface ThumbRead {
  src: string
  next?: Promise<string | null>
}

/** The boards' small pictures read, by their file, its mark and the board's size; capped, the oldest going first. */
const thumbs = new Map<string, Promise<ThumbRead | null>>()
const THUMBS_MAX = 200

const pngSrc = (png: string): string => `data:image/png;base64,${png}`
const thumbKey = (at: BoardAt, size: Pick<Board, 'w' | 'h'>): string => JSON.stringify([at.projectId, at.folder, at.file, at.stamp ?? '', size.w, size.h])

/** A board's small picture, read once per mark and size; `null` when the server has none to give (no Chrome on its computer, say). */
function boardThumb(host: Pick<ModuleHost, 'call'>, at: BoardAt, size: Pick<Board, 'w' | 'h'>): Promise<ThumbRead | null> {
  const key = thumbKey(at, size)
  let thumb = thumbs.get(key)
  if (!thumb) {
    const read = (fresh: boolean) => designsClient(host).thumb(at.projectId, { folder: at.folder, file: at.file, ...(fresh ? { fresh } : {}) })
    thumb = read(false).then(first => {
      if (first === null) return null
      // The picture of the board as it was: shown at once, the new one asked for, which the server answers once it is drawn.
      if (first.stale) return { src: pngSrc(first.png), next: read(true).then(now => (now === null ? null : pngSrc(now.png))) }
      return { src: pngSrc(first.png) }
    })
    // A read that failed is asked again by the next one.
    thumb.catch(() => thumbs.delete(key))
    thumbs.set(key, thumb)
    if (thumbs.size > THUMBS_MAX) thumbs.delete(thumbs.keys().next().value!)
  }
  return thumb
}

/**
 * A board's small picture, for its design's card: an address an `<img>` shows. None while it is
 * read; `null` when there is none to have, and the card draws the board's page itself. The last one
 * read stays while a newer one is read, so a board being rewritten does not blink.
 */
export function useBoardThumb(host: Pick<ModuleHost, 'call'>, at: BoardAt, size: Pick<Board, 'w' | 'h'>): string | null | undefined {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  const key = thumbKey(at, size)
  useEffect(() => {
    let live = true
    const show = (read: string | null) => {
      if (live) setSrc(read)
    }
    boardThumb(host, at, size).then(
      read => {
        show(read?.src ?? null)
        read?.next?.then(show, () => {})
      },
      () => show(null),
    )
    return () => {
      live = false
    }
    // `key` says all of `at` and `size` that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return src
}
