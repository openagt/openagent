import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowUpRight, Check, EyeOff, Pencil, Square, Type, Undo2, type LucideIcon } from 'lucide-react'
import { AlertDialog, Button, cn, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import { REPOSITORY } from '../src/repository.js'
import { OWN, type Picture } from './capture.js'
import { COLOURS, drawsSomething, NOTE, paint, type Mark, type Point, type Tool } from './marks.js'

// Drawing on a picture before it is attached (#2768, the mock's board 3): the picture on a dotted
// stage, over it the tools (a box, an arrow, the pen, a note, and Hide, which blacks out what must
// not be shown), four colours and Undo. "Attach to the report" hands the marks over to be drawn
// into the picture; "Take it again" goes back to the capture's bar with nothing kept.

const TOOLS: { tool: Tool; label: string; icon: LucideIcon }[] = [
  { tool: 'box', label: 'Box', icon: Square },
  { tool: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { tool: 'pen', label: 'Pen', icon: Pencil },
  { tool: 'note', label: 'Note', icon: Type },
  { tool: 'hide', label: 'Hide: black out a part', icon: EyeOff },
]

/** The stage's room around the picture, each side. */
const ROOM = 24

/** A note as it is typed, before it is a mark. */
interface Typing {
  at: Point
  text: string
}

export function Editor({
  picture,
  label,
  onAttach,
  onAgain,
  onScreen,
}: {
  picture: Picture
  /** How the picture was taken, in a word ("Area"). */
  label: string
  /** Attach the picture with these marks on it. */
  onAttach: (marks: Mark[]) => void
  /** Keep nothing, and capture again. */
  onAgain: () => void
  /** Keep nothing, and take the screen itself through the browser's prompt: offered where a frame of the page came out blank and the page may ask. */
  onScreen?: (() => void) | undefined
}) {
  const [tool, setTool] = useState<Tool>('box')
  const [colour, setColour] = useState<string>(COLOURS.Red)
  const [marks, setMarks] = useState<Mark[]>([])
  const [drawing, setDrawing] = useState<Mark | null>(null)
  const [typing, setTyping] = useState<Typing | null>(null)
  /** How large the picture is shown: never larger than it is, smaller where the stage has less room. */
  const [fit, setFit] = useState(1)
  // Kept as state, not refs: the dialog mounts them a render after the editor, and each is used once it is there.
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const width = picture.canvas.width / picture.ratio
  const height = picture.canvas.height / picture.ratio

  useLayoutEffect(() => {
    if (!stage || typeof ResizeObserver === 'undefined') return
    const measure = () => setFit(Math.min(1, (stage.clientWidth - 2 * ROOM) / width, (stage.clientHeight - 2 * ROOM) / height))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage, width, height])

  useEffect(() => {
    if (canvas) paint(canvas, picture, drawing ? [...marks, drawing] : marks)
  }, [canvas, picture, marks, drawing])

  /** Where the pointer is on the picture, in the picture's CSS pixels. */
  const pointOf = (event: PointerEvent): Point => {
    const rect = canvas!.getBoundingClientRect()
    const shown = rect.width > 0 ? rect.width / width : 1
    return [Math.min(Math.max((event.clientX - rect.left) / shown, 0), width), Math.min(Math.max((event.clientY - rect.top) / shown, 0), height)]
  }
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    const at = pointOf(event)
    if (tool === 'note') {
      // The press that takes the keyboard from a note commits it first (its blur); this one starts the next.
      event.preventDefault()
      setTyping({ at, text: '' })
      return
    }
    canvas?.setPointerCapture?.(event.pointerId)
    setDrawing(tool === 'pen' ? { kind: 'pen', colour, points: [at] } : tool === 'hide' ? { kind: 'hide', from: at, to: at } : { kind: tool, colour, from: at, to: at })
  }
  const onMove = (event: PointerEvent) => {
    if (!drawing) return
    const at = pointOf(event)
    setDrawing(drawing.kind === 'pen' ? { ...drawing, points: [...drawing.points, at] } : drawing.kind === 'note' ? drawing : { ...drawing, to: at })
  }
  const onUp = () => {
    if (drawing && drawsSomething(drawing)) setMarks(was => [...was, drawing])
    setDrawing(null)
  }
  const commitNote = () => {
    if (typing && typing.text.trim() !== '') setMarks(was => [...was, { kind: 'note', colour, at: typing.at, text: typing.text.trim() }])
    setTyping(null)
  }
  const undo = () => setMarks(was => was.slice(0, -1))
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !(event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault()
      undo()
    }
  }
  const onNoteKey = (event: KeyboardEvent) => {
    // Pressed to compose a character: the keyboard's, not the note's.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      commitNote()
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      setTyping(null)
    }
  }

  return (
    // Its presses alone close it: Esc and a press beside it would lose what was drawn.
    <AlertDialog.Root open>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop {...{ [OWN]: '' }} className="report-bug-scrim fixed inset-0" />
        <AlertDialog.Popup {...{ [OWN]: '' }} aria-label="Draw on the picture" className="report-bug-editor fixed inset-x-16 inset-y-10 flex flex-col overflow-hidden rounded-lg bg-card text-sm shadow-lg ring-1 ring-hairline outline-none max-md:inset-2" onKeyDown={onKeyDown}>
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
            <span className="font-semibold">{label}</span>
            <span className="ml-1 text-xs text-muted-foreground tabular-nums">
              {Math.round(width)} × {Math.round(height)}
            </span>
            <Rule />
            <div role="toolbar" aria-label="Tools" className="flex items-center gap-1">
              {TOOLS.map(({ tool: each, label: name, icon: Icon }) => (
                <Tooltip key={each}>
                  <TooltipTrigger render={<Button type="button" variant="ghost" size="icon" aria-label={name} aria-pressed={tool === each} className={cn('text-muted-foreground', tool === each && 'bg-accent text-foreground')} onClick={() => setTool(each)} />}>
                    <Icon className="size-4" aria-hidden />
                  </TooltipTrigger>
                  <TooltipContent>{name}</TooltipContent>
                </Tooltip>
              ))}
            </div>
            <Rule />
            <div role="toolbar" aria-label="Colour" className="flex items-center gap-1">
              {Object.entries(COLOURS).map(([name, value]) => (
                <button key={value} type="button" aria-label={name} aria-pressed={colour === value} className="focus-ring flex size-7 items-center justify-center rounded-full" onClick={() => setColour(value)}>
                  <span className={cn('size-4 rounded-full ring-1 ring-foreground/15 ring-inset', colour === value && 'report-bug-swatch-on')} style={{ backgroundColor: value }} />
                </button>
              ))}
            </div>
            <Rule />
            <Tooltip>
              <TooltipTrigger render={<Button type="button" variant="ghost" size="icon" aria-label="Undo" className="text-muted-foreground" disabled={marks.length === 0} onClick={undo} />}>
                <Undo2 className="size-4" aria-hidden />
              </TooltipTrigger>
              <TooltipContent>Undo</TooltipContent>
            </Tooltip>
            <span className="flex-1" />
            <Button type="button" variant="ghost" className="text-muted-foreground" onClick={onAgain}>
              Take it again
            </Button>
            <Button type="button" onClick={() => onAttach(marks)}>
              <Check className="size-4" aria-hidden />
              Attach to the report
            </Button>
          </div>
          <div ref={setStage} className="report-bug-stage flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <div className="relative shrink-0 overflow-hidden rounded-sm shadow-lg ring-1 ring-hairline" style={{ width: width * fit, height: height * fit }}>
              <canvas
                ref={setCanvas}
                aria-label="The picture"
                width={picture.canvas.width}
                height={picture.canvas.height}
                className={cn('block size-full touch-none', tool === 'note' ? 'cursor-text' : 'cursor-crosshair')}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
              />
              {typing && (
                <textarea
                  autoFocus
                  aria-label="Note"
                  rows={2}
                  value={typing.text}
                  onChange={event => setTyping({ ...typing, text: event.target.value })}
                  onBlur={commitNote}
                  onKeyDown={onNoteKey}
                  className="report-bug-note absolute origin-top-left resize-none outline-none"
                  style={{ left: typing.at[0] * fit, top: typing.at[1] * fit, transform: `scale(${fit})`, width: NOTE.width + 2 * NOTE.padX, padding: `${NOTE.padY}px ${NOTE.padX}px`, borderRadius: NOTE.corner, fontSize: NOTE.size, lineHeight: `${NOTE.line}px`, backgroundColor: colour }}
                />
              )}
            </div>
          </div>
          <div className="flex min-h-10 shrink-0 items-center gap-2 border-t border-border px-4 py-1 text-xs text-muted-foreground">
            <EyeOff className="size-3.5 shrink-0" aria-hidden />
            <p>Hide blacks out what must not be shown: {REPOSITORY} is public.</p>
            {picture.blank && (
              <p className="ml-auto flex items-center gap-2">
                A frame of this page cannot be drawn from the page, and is blank here.
                {onScreen && (
                  <Button type="button" variant="secondary" size="sm" onClick={onScreen}>
                    Take the screen instead
                  </Button>
                )}
              </p>
            )}
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function Rule() {
  return <span aria-hidden className="mx-2 h-5 w-px bg-border" />
}
