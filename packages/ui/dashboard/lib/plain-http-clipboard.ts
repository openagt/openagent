// A workaround for a dashboard opened over plain http at a name that is not localhost (a Tailscale
// name, say): the browser gives such a page no `navigator.clipboard`, so each press that copies (a
// session's link, its resume command, a message, a sign-in code) did nothing and said nothing. The
// browser's older way to copy works there, as T3 Code falls back to it.

/** Give a page the browser keeps the clipboard from one that copies text; returns the undo, for the tests. */
export function workAroundPlainHttpClipboard(): () => void {
  if (navigator.clipboard) return () => {}
  const writeText = async (text: string): Promise<void> => {
    const focused = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined
    const field = document.createElement('textarea')
    field.value = text
    // On a phone: no keyboard comes up for it, and the page does not zoom in on it.
    field.readOnly = true
    field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px'
    // Beside what has the keyboard: a menu or a dialog that loses it to the page closes.
    ;(focused?.parentElement ?? document.body).append(field)
    field.focus({ preventScroll: true })
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    focused?.focus({ preventScroll: true })
    if (!copied) throw new Error('The browser did not copy it')
  }
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return () => void Reflect.deleteProperty(navigator, 'clipboard')
}
