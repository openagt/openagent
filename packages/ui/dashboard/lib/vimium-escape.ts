// A workaround for the browser extension Vimium (#2804), and the Vim-key extensions that do as it
// does (Vimium C, Tridactyl, Surfingkeys). In a text field, Vimium takes Esc for itself, to leave its
// insert mode: it takes the keyboard out of the field and keeps the key from the page, before any of
// the page's listeners. So a popup with a field (the ⌘K jump, a dialog's or a menu's search) stayed
// open, and only a second Esc, no field focused then, reached it. All the page sees of that first Esc
// is its field losing the keyboard to nothing while the window keeps it: the Esc is then pressed
// again, on that field, as the person pressed it.
//
// Only in a popup, or beside one that leaves the caret outside it (Session setup, opened by a click,
// leaves it in the message box: #2983): in a field on the page, such an Esc only leaves the field (in
// the message box an Esc that reached the page would stop the agent). Only where there is a mouse: on
// a phone, hiding the keyboard leaves a field the same way. And never for a field the page took the
// keyboard from itself (one it disabled or hid), nor for an Esc that did reach the page, nor for a press.

/** A popup open over the page, as `overlayOpen` (lib/shortcut.ts) reads them; a tooltip is none. */
const OPEN_POPUP = '[data-overlay]:not([data-overlay="hint"]):not([data-closed])'

/** An open popup the caret may stay outside of, typing on in a field of the page: an Esc there is for it. */
const OPEN_BESIDE = `${OPEN_POPUP}[data-caret-outside]`

/** Whether an Esc in `field` is for a popup: the one it is in, or one open beside it. */
const forPopup = (field: Element): boolean => field.closest(OPEN_POPUP) !== null || document.querySelector(OPEN_BESIDE) !== null

/** The inputs Vimium enters its insert mode in are all but these, as it reads them. */
const NOT_TYPED_IN = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'reset', 'submit'])

/** How long after an Esc that reached the page a field losing the keyboard is that Esc's doing (the popup it closed), in ms. */
const ESCAPE_SEEN_MS = 500

function typedIn(element: EventTarget | null): element is HTMLElement {
  if (element instanceof HTMLInputElement) return !NOT_TYPED_IN.has(element.type)
  return element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable)
}

/**
 * Press Esc again in a popup's field when an extension kept it from the page, as the field's
 * leaving shows; for as long as the page lives. Returns the undo, for the tests.
 */
export function workAroundVimiumEscape(): () => void {
  let pressing = false
  let escapeAt = -Infinity
  const press = () => void (pressing = true)
  const release = () => void (pressing = false)
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') escapeAt = performance.now()
  }
  const left = (event: FocusEvent) => {
    const field = event.target
    if (event.relatedTarget !== null || pressing || !typedIn(field) || !forPopup(field)) return
    if (performance.now() - escapeAt < ESCAPE_SEEN_MS || !matchMedia('(pointer: fine)').matches) return
    // A task later, once the browser has settled where the keyboard is: still in no field, the window
    // still in front, the popup still open, and the field still there to type in.
    setTimeout(() => {
      if (!document.hasFocus() || !field.isConnected || !forPopup(field) || typedIn(document.activeElement)) return
      if (field.matches(':disabled') || field.closest('[inert]') || !(field.checkVisibility?.() ?? true)) return
      if (performance.now() - escapeAt < ESCAPE_SEEN_MS) return
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true }))
    })
  }
  addEventListener('pointerdown', press, true)
  addEventListener('pointerup', release, true)
  addEventListener('pointercancel', release, true)
  addEventListener('keydown', escape, true)
  document.addEventListener('focusout', left, true)
  return () => {
    removeEventListener('pointerdown', press, true)
    removeEventListener('pointerup', release, true)
    removeEventListener('pointercancel', release, true)
    removeEventListener('keydown', escape, true)
    document.removeEventListener('focusout', left, true)
  }
}
