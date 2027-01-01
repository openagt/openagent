import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveConnection, LivePerson, ModuleHost, Y } from '@openagt/ui/module'
import type { Point } from './annotate.js'

// A design's live room (the server's `room`): every page open on the design is in it. Its document
// holds what is drawn on the boards (`drawings.ts`). In Team mode each page says where its pointer
// is, which the others draw as a cursor with the person's name, and the design's header shows who is
// there; on a computer of one person nobody is said to be there.

/** Where a pointer is: on a board, in its own pixels; or on the canvas beside the boards, in the canvas's. */
export interface Pointer {
  /** The board, by its file; none for the canvas. */
  file?: string
  at: Point
}

/** Someone else in the room: who, in which colour, and where their pointer is, if on the design. */
export interface Present {
  /** The page's own number in the room: one person may have the design open twice. */
  id: number
  person: LivePerson
  colour: string
  pointer?: Pointer | undefined
}

/** What a design's room gives its page: its document, who this page is, who else is there, and how to say where this page's pointer is. */
export interface DesignRoom {
  /** The room's document, once joined. */
  doc: Y.Doc | undefined
  /** This page's person, by login: in Team mode, once the server said. */
  login: string | undefined
  others: readonly Present[]
  /** Say where this page's pointer is now: none when it left the design. Said at most once a frame. */
  point: (pointer: Pointer | null) => void
}

/** The colours people's cursors take, each person always the same one. */
export const CURSOR_COLOURS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#0090ff', '#d6409f', '#12a594'] as const

/** A person's colour: the same on every page, from their login. */
export function colourOf(login: string): string {
  let hash = 0
  for (const char of login.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return CURSOR_COLOURS[Math.abs(hash) % CURSOR_COLOURS.length]!
}

/** What a page says in the room (its awareness state). */
interface Said {
  person?: LivePerson
  pointer?: Pointer | null
}

/** Join design `folder`'s room while the page shows it. */
export function useDesignRoom(host: ModuleHost, projectId: string, folder: string): DesignRoom {
  const [connection, setConnection] = useState<LiveConnection | undefined>(undefined)
  const [others, setOthers] = useState<readonly Present[]>([])
  const [login, setLogin] = useState<string | undefined>(undefined)
  // The host as it is now: a host made anew on a render is no reason to leave the room and join again.
  const hostNow = useRef(host)
  hostNow.current = host
  useEffect(() => {
    const room = hostNow.current.live(projectId, 'room', folder)
    setConnection(room)
    const read = (): void => {
      const found: Present[] = []
      room.awareness.getStates().forEach((state, id) => {
        const said = state as Said
        if (id === room.doc.clientID || !said.person) return
        found.push({ id, person: said.person, colour: colourOf(said.person.login), pointer: said.pointer ?? undefined })
      })
      setOthers(found.sort((a, b) => a.id - b.id))
    }
    // Who this page is, once the server says: in Team mode only, so a page of one person says nothing.
    const said = (): void => {
      const you = room.you()
      if (you && !room.awareness.getLocalState()) room.awareness.setLocalState({ person: you, pointer: null } satisfies Said)
      setLogin(you?.login)
    }
    room.awareness.on('change', read)
    const stop = room.onStatus(said)
    said()
    return () => {
      stop()
      room.awareness.off('change', read)
      room.close()
      setConnection(undefined)
      setOthers([])
      setLogin(undefined)
    }
  }, [projectId, folder])

  const frame = useRef<number | undefined>(undefined)
  const next = useRef<Pointer | null>(null)
  useEffect(() => () => cancelAnimationFrame(frame.current ?? 0), [])
  const point = useMemo(
    () => (pointer: Pointer | null) => {
      next.current = pointer
      if (frame.current !== undefined || !connection) return
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined
        const was = connection.awareness.getLocalState() as Said | null
        if (was?.person) connection.awareness.setLocalStateField('pointer', next.current)
      })
    },
    [connection],
  )
  return { doc: connection?.doc, login, others, point }
}
