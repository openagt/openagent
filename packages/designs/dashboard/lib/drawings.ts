import { useEffect, useMemo, useRef, useState } from 'react'
import { Y } from '@openagt/ui/module'
import { isBoardFile } from '../../src/design.js'
import { marksOf, stateOf, type Mark } from '../../src/thread.js'

// What is drawn on a design's boards, and on its canvas between them, kept in the design's live
// room: every page open on it draws the same, a change made on one shows on the others while it is
// made, and the room keeps the drawings after the last page leaves. A drawing stays until someone
// deletes it, also once it went with a comment, which it then names. Each page undoes and redoes
// its own changes, not the others'.

/** One thing drawn on a board, or on the canvas, and where it stands. */
export interface Drawing {
  id: string
  /** The board it is on, by its file, its mark in the board's pixels; none on the canvas beside the boards, its mark in the canvas's. */
  file?: string
  mark: Mark
  /** When it was drawn: the later ones are drawn over the earlier. */
  at: number
  /** Who drew it, by login: on a computer shared by a team. */
  by?: string
  /** The comment it went with, by its id. */
  asked?: string
  /** The view of its board it was drawn on, and the width a page board had: it shows there only. */
  state?: string
  width?: number
}

/** What a drawing is made of: the rest is said by the store. */
export type NewDrawing = Pick<Drawing, 'mark'> & Partial<Pick<Drawing, 'file' | 'state' | 'width'>>

/** The room's map of drawings, by their ids. */
export const DRAWINGS = 'drawings'

/** A drawing as a page put it in the room, checked as a comment's marks are; none if it is no drawing. */
export function drawingOf(id: string, value: unknown): Drawing | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const mark = marksOf([raw['mark']])[0]
  const file = raw['file']
  const at = raw['at']
  if (!mark || (file !== undefined && (typeof file !== 'string' || !isBoardFile(file))) || typeof at !== 'number' || !Number.isFinite(at)) return undefined
  const word = (key: string) => (typeof raw[key] === 'string' && raw[key] !== '' ? { [key]: (raw[key] as string).slice(0, 100) } : {})
  // On the canvas, a drawing is in no board's view.
  if (file === undefined) return { id, mark, at, ...word('by'), ...word('asked') }
  const state = stateOf(raw['state'])
  const width = raw['width']
  return { id, file, mark, at, ...word('by'), ...word('asked'), ...(state !== undefined ? { state } : {}), ...(typeof width === 'number' && Number.isFinite(width) && width > 0 ? { width } : {}) }
}

export interface Drawings {
  /** Every drawing, the earliest first. */
  all: readonly Drawing[]
  /** Draw it: its id. */
  add(drawing: NewDrawing): string
  /** Change what it looks like or where it is; `goingOn`, the change goes on from the last one (a drag), one step of undo with it. */
  change(id: string, mark: Mark, goingOn?: boolean): void
  remove(id: string): void
  /** They went with comment `comment`. */
  asked(ids: readonly string[], comment: string): void
  undo(): void
  redo(): void
}

/** The drawings of `doc` (a live room's; none yet, a page's own until it comes), drawn as `by`. */
export function useDrawings(doc: Y.Doc | undefined, by: string | undefined, onStep?: () => void): Drawings {
  const own = useMemo(() => new Y.Doc(), [])
  const shared = doc ?? own
  const [all, setAll] = useState<readonly Drawing[]>([])
  // This page's changes, by this mark: what its undo takes back.
  const [mine] = useState(() => ({}))
  const undoing = useRef<Y.UndoManager | undefined>(undefined)
  const made = useRef(0)
  const byNow = useRef(by)
  byNow.current = by
  // Told of each new step of undo: the page keeps one history of all it did, the drawings' steps among the rest.
  const onStepNow = useRef(onStep)
  onStepNow.current = onStep

  useEffect(() => {
    const map = shared.getMap<unknown>(DRAWINGS)
    // A step of undo is one change, or one drag: each change starts a step unless it goes on.
    const manager = new Y.UndoManager(map, { trackedOrigins: new Set([mine]), captureTimeout: Number.MAX_SAFE_INTEGER })
    undoing.current = manager
    // A step done, not one done again: a redo puts its step back on the same stack.
    manager.on('stack-item-added', ({ type }: { type: 'undo' | 'redo' }) => {
      if (type === 'undo' && !manager.redoing) onStepNow.current?.()
    })
    const read = () => {
      const found: Drawing[] = []
      map.forEach((value, id) => {
        const drawing = drawingOf(id, value)
        if (drawing) found.push(drawing)
      })
      setAll(found.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)))
    }
    map.observe(read)
    read()
    return () => {
      map.unobserve(read)
      manager.destroy()
      undoing.current = undefined
    }
  }, [shared, mine])

  useEffect(() => () => own.destroy(), [own])

  return useMemo(() => {
    const map = () => shared.getMap<unknown>(DRAWINGS)
    const write = (change: (drawings: Y.Map<unknown>) => void, goingOn = false) => {
      if (!goingOn) undoing.current?.stopCapturing()
      shared.transact(() => change(map()), mine)
    }
    const stored = (drawing: Drawing): Record<string, unknown> => {
      const { id: _id, ...rest } = drawing
      return rest
    }
    const update = (id: string, to: (was: Drawing) => Drawing, goingOn = false) => {
      const was = drawingOf(id, map().get(id))
      if (was) write(drawings => drawings.set(id, stored(to(was))), goingOn)
    }
    return {
      all,
      add(drawing) {
        const id = `${shared.clientID.toString(36)}-${Date.now().toString(36)}-${(made.current++).toString(36)}`
        const who = byNow.current
        write(drawings => drawings.set(id, { ...drawing, at: Date.now(), ...(who !== undefined ? { by: who } : {}) }))
        return id
      },
      change: (id, mark, goingOn) => update(id, was => ({ ...was, mark }), goingOn),
      remove: id => write(drawings => drawings.delete(id)),
      asked(ids, comment) {
        undoing.current?.stopCapturing()
        // Not a change to take back: the comment went.
        shared.transact(() => {
          for (const id of ids) {
            const was = drawingOf(id, map().get(id))
            if (was) map().set(id, stored({ ...was, asked: comment }))
          }
        })
      },
      undo: () => void undoing.current?.undo(),
      redo: () => void undoing.current?.redo(),
    }
  }, [all, shared, mine])
}
