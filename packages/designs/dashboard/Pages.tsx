import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Ellipsis, Plus, X } from 'lucide-react'
import { CodeWords,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MenuTick,
  buttonVariants,
  cn,
  useAction,
} from '@openagt/ui/module'
import type { CanvasPage } from '../src/design.js'
import { Quiet } from './AnswerActions.js'
import { withMod } from './lib/keys.js'
import type { PageActs } from './lib/pages.js'

// A design's pages, as claude.ai's canvas has them: a button that names the page open, and its
// menu: the pages, the open one ticked, then New page. Each page's "…" renames it, makes a copy of
// it with its boards, copies a link to it, moves it up or down among the others, and deletes it,
// its boards with it, once the person says so. A new page opens with its title to type over, in
// the button's place; so does one renamed.

/** The Pages button and its menu. Without `acts`, the pages are only switched between. */
export function PagesMenu({
  pages,
  open,
  onOpen,
  acts,
  link,
  onChanged,
  onDeleted,
}: {
  pages: readonly CanvasPage[]
  /** The page open, by its id. */
  open: string
  onOpen: (page: string) => void
  acts?: PageActs | undefined
  /** A page's address, for Copy link. */
  link?: (page: string) => string
  /** The pages were changed from here, other than by a delete. */
  onChanged?: () => void
  /** A page was deleted from here. */
  onDeleted?: (page: CanvasPage) => void
}) {
  const { error, run } = useAction()
  const shown = pages.find(page => page.id === open) ?? pages[0]!
  // The open page's title is typed over, in the button's place; the field has the keyboard, which the menu, closing, leaves it.
  const [renaming, setRenaming] = useState(false)
  const typing = useRef(false)
  const typeOver = () => {
    typing.current = true
    setRenaming(true)
  }
  // A key ended the typing: the keyboard goes back to the button, which is there again.
  const button = useRef<HTMLButtonElement>(null)
  const keyed = useRef(false)
  useEffect(() => {
    if (renaming || !keyed.current) return
    keyed.current = false
    button.current?.focus()
  }, [renaming])
  // The page a delete asks about, and the one to open once it is gone, when it is the one open.
  const [deleting, setDeleting] = useState<{ page: CanvasPage; then: string | undefined; asked: boolean } | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  const did = <T extends { ok: boolean }>(doing: Promise<T>): Promise<T> => doing.then(done => (done.ok && onChanged?.(), done))

  const add = () =>
    acts &&
    void run(async () => {
      const made = await did(acts.add())
      if (made.ok) {
        onOpen(made.page)
        typeOver()
      }
      return made
    }, 'Could not add the page')
  const rename = (title: string) => {
    if (!typing.current) return
    typing.current = false
    setRenaming(false)
    const next = title.replace(/\s+/g, ' ').trim()
    if (acts && next !== '' && next !== shown.title) void run(() => did(acts.rename(shown.id, next)), 'Could not rename the page')
  }
  const duplicate = (page: CanvasPage) =>
    acts &&
    void run(async () => {
      const made = await did(acts.duplicate(page.id))
      if (made.ok) onOpen(made.page)
      return made
    }, 'Could not copy the page')
  const copy = (page: CanvasPage) =>
    link &&
    void navigator.clipboard?.writeText(link(page.id)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })

  return (
    <>
      {renaming && (
        <input
          autoFocus
          aria-label={`A new title for ${shown.title}`}
          defaultValue={shown.title}
          onFocus={event => event.target.select()}
          onBlur={event => rename(event.target.value)}
          onKeyDown={event => {
            event.stopPropagation()
            if ((event.key !== 'Enter' && event.key !== 'Escape') || event.nativeEvent.isComposing) return
            // The key is the field's alone: Enter does not go on to press what the keyboard moves to.
            event.preventDefault()
            keyed.current = true
            if (event.key === 'Enter') return rename(event.currentTarget.value)
            typing.current = false
            setRenaming(false)
          }}
          className="h-7 w-40 min-w-0 rounded-md bg-card px-2 text-sm text-foreground ring-1 ring-info outline-none"
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger ref={button} aria-label={`Page: ${shown.title}`} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'max-w-48 min-w-0 shrink-0 gap-1 px-2 data-[popup-open]:bg-accent', renaming && 'hidden')}>
          <span className="min-w-0 truncate">{shown.title}</span>
          {copied ? <Check aria-hidden className="size-3.5 shrink-0 text-success" /> : <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
        </DropdownMenuTrigger>
        {/* A title's field, opened from here, keeps the keyboard: the menu does not take it back for its button. */}
        <DropdownMenuContent align="start" className="min-w-56" finalFocus={() => !typing.current}>
          <DropdownMenuRadioGroup value={shown.id} onValueChange={value => onOpen(String(value))}>
            {pages.map((page, at) => (
              <div key={page.id} className="flex items-center gap-1">
                <DropdownMenuRadioItem value={page.id} className="min-w-0 flex-1">
                  <span className="min-w-0 flex-1 truncate">{page.title}</span>
                  <MenuTick on={page.id === shown.id} />
                </DropdownMenuRadioItem>
                {acts && (
                  <DropdownMenuSub>
                    {/* The kit's row that opens a menu beside it, without its arrow: the dots say it. */}
                    <DropdownMenuSubTrigger aria-label={`${page.title}: more`} className="flex-none px-1.5 text-muted-foreground [&>svg:last-child]:hidden">
                      <Ellipsis aria-hidden className="size-4" />
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="min-w-40">
                      <DropdownMenuItem
                        onClick={() => {
                          onOpen(page.id)
                          // Once the menu is closed, and the page open: the field is its title's.
                          typing.current = true
                          setTimeout(() => setRenaming(true))
                        }}
                      >
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => duplicate(page)}>Duplicate</DropdownMenuItem>
                      {link && <DropdownMenuItem onClick={() => copy(page)}>Copy link</DropdownMenuItem>}
                      {pages.length > 1 && (
                        <>
                          <DropdownMenuItem disabled={at === 0} onClick={() => void run(() => did(acts.move(page.id, at - 1)), 'Could not move the page')}>
                            Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem disabled={at === pages.length - 1} onClick={() => void run(() => did(acts.move(page.id, at + 1)), 'Could not move the page')}>
                            Move down
                          </DropdownMenuItem>
                        </>
                      )}
                      <DropdownMenuSeparator />
                      {/* A design keeps one page at least. */}
                      <DropdownMenuItem disabled={pages.length === 1} onClick={() => setDeleting({ page, then: page.id === shown.id ? (pages[at - 1] ?? pages[at + 1])?.id : undefined, asked: true })} className="text-destructive">
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
              </div>
            ))}
          </DropdownMenuRadioGroup>
          {acts && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={add}>
                <Plus aria-hidden className="size-4" />
                New page
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <span role="alert" className="truncate text-xs text-danger max-md:hidden">
          <CodeWords text={error} />
        </span>
      )}
      {acts && deleting && (
        <ConfirmDialog
          open={deleting.asked}
          onOpenChange={asked => setDeleting({ ...deleting, asked })}
          title={`Delete ${deleting.page.title}?`}
          body={`Its boards are deleted too. You can undo this with ${withMod('Z')} until you do anything else.`}
          confirmLabel="Delete"
          confirmBusyLabel="Deleting…"
          onConfirm={() => acts.remove(deleting.page.id)}
          onSuccess={() => {
            if (deleting.then !== undefined) onOpen(deleting.then)
            onDeleted?.(deleting.page)
          }}
          fallbackError="Could not delete the page"
        />
      )}
    </>
  )
}

/**
 * What the canvas says of a page just deleted, over its top: "Deleted Page 2. ⌘Z puts it back.",
 * with Undo, which does the same. It stays while the delete is the last thing done on the design.
 */
export function PageDeleted({ page, onUndo, onGone }: { page: CanvasPage; onUndo: () => Promise<{ ok: true } | { ok: false; error: string }>; onGone: () => void }) {
  const { busy, error, run } = useAction()
  return (
    <div role="status" data-page-deleted className="absolute top-3 left-1/2 z-20 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground py-1.5 pr-1.5 pl-3 text-xs text-background shadow-md">
      <span className="min-w-0 truncate">Deleted {page.title}. {withMod('Z')} puts it back.</span>
      <Quiet label="Undo" disabled={busy} onClick={() => void run(onUndo, 'Could not put the page back')} className="shrink-0 font-medium text-background hover:text-background hover:underline" />
      {/* In the note's own colour: red can hardly be read on it. */}
      {error && <span role="alert" className="shrink-0"><CodeWords text={error} /></span>}
      <button type="button" aria-label="Close" onClick={onGone} className="focus-ring flex size-5 shrink-0 items-center justify-center rounded-sm text-background opacity-70 hover:opacity-100">
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}
