import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AppWindow, Bug, Camera, ChevronDown, Image as ImageIcon, SquareDashed, X, type LucideIcon } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ImageViewer, Input, OptionLabel, Textarea } from '@openagt/ui/module'
import { REPOSITORY } from '../src/repository.js'
import { OWN } from './capture.js'
import type { Attachment, Draft } from './draft.js'

// The report as it is written (#2768, the mock's boards 1 and 4): a panel beside the rail's press,
// with a title, the text, what was captured under it, and Capture, whose menu offers each way of
// taking a picture. It is no popover: it stays open while the person looks at the page they write
// about, until its X, Esc, or the press again.

/** A way of capturing the dashboard, as the Capture menu offers it. */
export type CaptureKind = 'page' | 'area'

const CAPTURES: { kind: CaptureKind; label: string; about: string; icon: LucideIcon }[] = [
  { kind: 'page', label: 'Page', about: 'This page as you see it', icon: AppWindow },
  { kind: 'area', label: 'Area', about: 'Drag out a part of the page', icon: SquareDashed },
]

/** How far the panel stands from the rail, and from the window's foot. */
const GAP = 8

export function ReportPanel({
  draft,
  onDraft,
  onCapture,
  onRemove,
  capturing,
  problem,
  opener,
  onClose,
}: {
  draft: Draft
  onDraft: (change: Partial<Pick<Draft, 'title' | 'text'>>) => void
  onCapture: (kind: CaptureKind) => void
  onRemove: (attachment: Attachment) => void
  /** A picture is being taken: Capture waits. */
  capturing: boolean
  /** Why the last capture gave nothing, in words for the person. */
  problem: string | undefined
  opener: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const [left, setLeft] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shown, setShown] = useState<Attachment | undefined>(undefined)

  // Beside the rail the press is on, not over it.
  useLayoutEffect(() => {
    const press = opener.current
    const rail = press?.closest('nav') ?? press
    setLeft((rail?.getBoundingClientRect().right ?? 0) + GAP)
  }, [opener])
  useEffect(() => title.current?.focus(), [])

  const close = () => {
    onClose()
    opener.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // Esc closes the menu or the picture shown first, each by itself.
    if (event.key === 'Escape' && !menuOpen && shown === undefined && !event.defaultPrevented) close()
  }

  return createPortal(
    <div
      ref={panel}
      {...{ [OWN]: '' }}
      role="dialog"
      aria-label="Report a bug"
      data-overlay="panel"
      className="fixed bottom-3 z-40 flex max-h-[calc(100vh-1.5rem)] w-104 max-w-[calc(100vw-5.5rem)] flex-col rounded-lg bg-card text-sm shadow-lg ring-1 ring-hairline"
      style={{ left }}
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center gap-2 py-2 pr-2 pl-4">
        <Bug className="size-4 shrink-0" aria-hidden />
        <h2 className="font-semibold">Report a bug</h2>
        <span className="min-w-0 truncate text-muted-foreground">to {REPOSITORY}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" className="ml-auto text-muted-foreground" onClick={close}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-4 pt-1 pb-3">
        <Input ref={title} aria-label="Title" placeholder="Title" value={draft.title} onChange={event => onDraft({ title: event.target.value })} />
        <Textarea aria-label="What is wrong" placeholder="What is wrong, and what did you expect?" className="min-h-28 resize-none" value={draft.text} onChange={event => onDraft({ text: event.target.value })} />
        {draft.attachments.length > 0 && (
          <ul aria-label="Attached" className="flex flex-wrap gap-2">
            {draft.attachments.map((attachment, index) => (
              <li key={attachment.id} className="relative h-19 w-30 overflow-hidden rounded-md bg-muted ring-1 ring-hairline ring-inset">
                <button type="button" aria-label={`Show picture ${index + 1}, ${attachment.label}`} className="focus-ring block size-full" onClick={() => setShown(attachment)}>
                  <img src={attachment.url} alt="" className="size-full object-cover" />
                </button>
                <span className="report-chip pointer-events-none absolute bottom-1 left-1 flex items-center gap-1 rounded-sm px-1.5 text-xs font-medium">
                  <ImageIcon className="size-3" aria-hidden />
                  {attachment.label}
                </span>
                <button type="button" aria-label={`Remove picture ${index + 1}, ${attachment.label}`} className="report-chip focus-ring absolute top-1 right-1 flex size-5 items-center justify-center rounded-full" onClick={() => onRemove(attachment)}>
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger render={<Button type="button" variant="secondary" size="sm" loading={capturing} />}>
              <Camera className="size-4" aria-hidden />
              Capture
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
            </DropdownMenuTrigger>
            {/* Beside the panel, as the panel is beside the rail: over it, it would cover the text. */}
            <DropdownMenuContent {...{ [OWN]: '' }} anchor={panel} side="right" align="end" sideOffset={GAP} className="w-72">
              {CAPTURES.map(({ kind, label, about, icon: Icon }) => (
                <DropdownMenuItem key={kind} onClick={() => onCapture(kind)}>
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <OptionLabel label={label} description={about} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {capturing ? (
            <span role="status" className="text-xs text-muted-foreground">
              Taking the picture…
            </span>
          ) : (
            draft.attachments.length === 0 && problem === undefined && <span className="text-xs text-muted-foreground">A picture goes with the report</span>
          )}
        </div>
        {problem !== undefined && (
          <p role="alert" className="text-xs text-danger">
            {problem}
          </p>
        )}
      </div>
      <ImageViewer src={shown?.url} onClose={() => setShown(undefined)} />
    </div>,
    document.body,
  )
}
