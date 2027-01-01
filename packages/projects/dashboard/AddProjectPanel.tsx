import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CodeWords, BACKDROP_CLASS, Button, cn, DIALOG_POPUP_CLASS, DIALOG_PRESSES_CLASS, Input, projectsChanged, useAction, useModuleHost, useProjects } from '@openagt/ui/module'
import { PathStrip } from './PathStrip.js'
import { addFromAddress, addProject } from './calls.js'

/** The dialog's title, as every dialog's. */
const TITLE = 'mb-3 text-base font-semibold'
/** Its presses, under what it says, primary last. */
const PRESSES = cn('mt-6 flex gap-2', DIALOG_PRESSES_CLASS)

// Add a project (#396/#1150): the panel that adds a repo picked in the Add a project dialog, the
// jump or the Repos menu. The pick is the whole ask: a folder on this computer is added, and a
// repository's address cloned and added, as the panel opens, with no question first (#2848). It
// shows that the add is on its way, or why it was not made; once the project is there it closes, and
// whoever opened it shows the project (#3086). Opened with an empty address, it asks for one.
//
// The agents' records stay on this computer; the project's Agent data page shares them later.
//
// It behaves like the dialog it claims to be (#948): Esc closes, Tab stays inside, focus
// returns to the opener on close.
export function AddProjectPanel({
  folder,
  address,
  opener,
  onAdded,
  onClose,
}: {
  /** The repository's folder on this computer: added as it is. */
  folder?: string | undefined
  /** The repository's address, when there is no folder: cloned and added at once when given; empty, it is typed here. */
  address?: string | undefined
  /** The control that opened it, given focus back when it closes: the menu it was picked in is gone by then. */
  opener: RefObject<HTMLElement | null>
  /** The project was added: its folder, for the picker to pick it once the projects are read again, as the panel closes. */
  onAdded: (path: string) => void
  onClose: () => void
}) {
  const [typed, setTyped] = useState(address ?? '')
  // The repo handed in is on its way: there is nothing to press yet.
  const [adding, setAdding] = useState(folder !== undefined || Boolean(address?.trim()))
  // The folder just added, until the projects read again have it: still on its way, as the person sees it.
  const [added, setAdded] = useState<string | null>(null)
  const { busy: running, error, run } = useAction()
  const busy = running || added !== null
  const projects = useProjects()
  const panelRef = useRef<HTMLDivElement>(null)
  const host = useModuleHost()

  // Closed, it hands the keyboard back to the control that opened it, unless the person has it
  // elsewhere by then: a project just added opens on its message box, which takes the caret.
  // The panel is off the page by now, so a keyboard that was in it is on the page's body.
  useEffect(
    () => () => {
      if (document.activeElement === null || document.activeElement === document.body) opener.current?.focus()
    },
    [opener],
  )

  // Closed in the same beat as its opener shows the project: nothing is left to say or press.
  const listed = added !== null && projects.some(project => project.path === added)
  useEffect(() => {
    if (listed) onClose()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed])

  // Install + register; by address, clone first.
  const add = async () => {
    const from = typed.trim()
    if (busy || (folder === undefined && !from)) return
    const outcome = await run(() => (folder === undefined ? addFromAddress(host, from) : addProject(host, folder)), 'Could not add the project.')
    if (!outcome.ok) return setAdding(false)
    projectsChanged({ added: true })
    setAdded(outcome.value.path)
    onAdded(outcome.value.path)
  }
  useEffect(() => {
    if (!adding) return
    // Escape is heard by what has the keyboard.
    panelRef.current?.focus()
    void add()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void add()
  }

  // The dialog contract: Esc closes; Tab cycles inside rather than escaping to the page.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !panelRef.current) return
    // Nothing to press while the repo handed in is being added: the keyboard stays on the panel.
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')].filter(
      el => !el.hasAttribute('disabled'),
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first || !last) {
      e.preventDefault()
      return
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  // On the page's body: opened from a control inside a form (the launcher's), its own form would be
  // nested in that one, and a press of its Add would send the page's.
  return createPortal(
    <div className="fixed inset-0 z-50" onKeyDown={onKeyDown}>
      {/* Click-away closes, same as dismissing the dropdown it was opened from. */}
      <div className={BACKDROP_CLASS} onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        data-overlay="dialog"
        aria-modal="true"
        aria-label="Add project"
        className={cn(DIALOG_POPUP_CLASS, 'md:w-[min(28rem,calc(100vw-2rem))]')}
      >
        {adding ? (
          <>
            <p role="status" className={TITLE}>
              {folder === undefined ? 'Cloning the repository…' : 'Adding the project…'}
            </p>
            <p className="flex">
              <PathStrip path={folder ?? typed.trim()} />
            </p>
          </>
        ) : folder === undefined ? (
          <form onSubmit={submit}>
            <p className={TITLE}>Add a project from a Git URL</p>
            <label className="mb-2 block text-sm text-muted-foreground" htmlFor="add-project-address">
              The repository&rsquo;s address. Any git host works.
            </label>
            <Input
              id="add-project-address"
              autoFocus
              value={typed}
              readOnly={busy}
              onChange={event => setTyped(event.target.value)}
              placeholder="github.com/you/project"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="font-mono"
            />
            <p className="mt-2 text-sm text-muted-foreground">OpenAgent clones it into ~/projects. If it is private, first add an account that can read it in Settings › Accounts.</p>
            {error && <p role="alert" className="mt-3 text-sm text-danger"><CodeWords text={error} /></p>}
            <div className={cn(PRESSES, 'justify-end')}>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={!typed.trim()}>
                {busy ? 'Cloning…' : 'Add'}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p className={TITLE}>The project was not added</p>
            <p className="flex">
              <PathStrip path={folder} />
            </p>
            {error && <p role="alert" className="mt-3 text-sm text-danger"><CodeWords text={error} /></p>}
            <div className={cn(PRESSES, 'justify-end')}>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" autoFocus loading={busy} onClick={() => void add()}>
                {busy ? 'Adding…' : 'Try again'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
